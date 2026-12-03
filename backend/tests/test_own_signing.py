"""Own signing engine — pure parts: box rules, PDF filling, seal, audit chain, reference."""
import asyncio
import io
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest
from pypdf import PdfReader

from app.services import field_rules, pdf_fill
from app.utils.reference import make_reference

DEMO = Path(__file__).resolve().parent.parent / "demo_tenancy_agreement.pdf"

CITIZEN = {"id": "cit", "type": "RADIO", "recipient": "tenant", "options": ["Yes", "No"], "label": "Australian Citizen or PR?",
           "page": 1, "positionX": 10, "positionY": 10, "width": 30, "height": 6}
GOVT = {"id": "gov", "type": "RADIO", "recipient": "tenant", "options": ["Yes", "No"], "label": "Govt support?",
        "showIf": {"field": "cit", "equals": "Yes"}, "page": 1, "positionX": 10, "positionY": 20, "width": 30, "height": 6}
DOB = {"id": "dob", "type": "TEXT", "recipient": "tenant", "dateInput": True, "label": "Date of birth",
       "page": 1, "positionX": 10, "positionY": 30, "width": 30, "height": 4}
ID = {"id": "id", "type": "ATTACHMENT", "recipient": "tenant", "label": "ID", "maxFiles": 2,
      "page": 1, "positionX": 10, "positionY": 40, "width": 30, "height": 4}
SIG = {"id": "sig", "type": "SIGNATURE", "recipient": "tenant", "page": 1, "positionX": 10, "positionY": 50, "width": 30, "height": 8}
OPSIG = {"id": "opsig", "type": "SIGNATURE", "recipient": "operator", "page": 1, "positionX": 60, "positionY": 50, "width": 30, "height": 8}
RENT = {"id": "rent", "type": "TEXT", "staffFill": True, "label": "Occupancy fee", "page": 1,
        "positionX": 60, "positionY": 10, "width": 30, "height": 4}
FIELDS = [CITIZEN, GOVT, DOB, ID, SIG, OPSIG, RENT]


def test_owner_split():
    assert {f["id"] for f in field_rules.fields_for(FIELDS, "tenant")} == {"cit", "gov", "dob", "id", "sig"}
    assert {f["id"] for f in field_rules.fields_for(FIELDS, "operator")} == {"opsig", "rent"}
    assert field_rules.fields_for(FIELDS, "viewer") == []


def test_show_if_hides_govt_question_for_non_citizens():
    tenant = field_rules.fields_for(FIELDS, "tenant")
    assert "Govt support?" in field_rules.missing(tenant, {"cit": "Yes"})
    assert "Govt support?" not in field_rules.missing(tenant, {"cit": "No"})
    assert field_rules.drop_hidden(tenant, {"cit": "No", "gov": "Yes"}) == {"cit": "No"}


def test_clean_values():
    assert field_rules.clean_value(DOB, "01/02/1999") == "01/02/1999"
    with pytest.raises(ValueError):
        field_rules.clean_value(DOB, "31/02/1999")  # not a real date
    with pytest.raises(ValueError):
        field_rules.clean_value(CITIZEN, "Maybe")
    ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    assert field_rules.clean_value(ID, ids) == ids
    with pytest.raises(ValueError):
        field_rules.clean_value(ID, ids + [str(uuid.uuid4())])  # max 2 files
    with pytest.raises(ValueError):
        field_rules.clean_value({"id": "d", "type": "DATE"}, "01/01/2020")  # date signed is automatic


def test_reference_format():
    ref = make_reference("6f2a9c1e-4b7d-4e0a-9d51-3c8e2f7a1b64", datetime(2026, 11, 30, 4, 0, tzinfo=timezone.utc))
    assert ref == "LH-20261130-6F2A9C"


def _png() -> bytes:
    from PIL import Image, ImageDraw
    img = Image.new("RGBA", (300, 100), (0, 0, 0, 0))
    ImageDraw.Draw(img).line([(10, 80), (150, 20), (290, 70)], fill=(20, 30, 80, 255), width=6)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def test_fill_draws_values_on_the_right_page():
    template = DEMO.read_bytes()
    items = [(RENT, "$350 per week"), (CITIZEN, "Yes"), (DOB, "01/02/1999"), (SIG, _png()),
             (ID, "Attached: passport.pdf"), ({**CITIZEN, "id": "t", "type": "CHECKBOX", "tickOnly": True,
                                                "options": None, "width": 3, "height": 2}, True)]
    out = pdf_fill.fill(template, items)
    reader = PdfReader(io.BytesIO(out))
    assert len(reader.pages) == pdf_fill.page_count(template)
    text = reader.pages[0].extract_text()
    assert "$350 per week" in text and "01/02/1999" in text and "Attached: passport.pdf" in text


def test_additional_tenant_page():
    page = pdf_fill.additional_tenant_page("LH-20261130-6F2A9C", 2, "John Lee",
                                           [("Australian Citizen or PR?", "No"), ("Date of birth", "05/06/2000")],
                                           _png(), "30/11/2026")
    text = PdfReader(io.BytesIO(page)).pages[0].extract_text()
    assert "Tenant 2" in text and "John Lee" in text and "05/06/2000" in text


def test_seal_makes_a_valid_signature():
    from app.utils import seal
    if not seal.is_configured():
        pytest.skip("no seal certificate in .env")
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext
    import base64
    from cryptography.hazmat.primitives.serialization import pkcs12
    from asn1crypto import x509
    from app.config import settings

    sealed = asyncio.run(seal.seal(DEMO.read_bytes(), "LH-TEST"))
    _, cert, _ = pkcs12.load_key_and_certificates(base64.b64decode(settings.seal_p12_base64),
                                                  settings.seal_p12_password.encode())
    from cryptography.hazmat.primitives.serialization import Encoding
    trust = x509.Certificate.load(cert.public_bytes(Encoding.DER))
    sig = PdfFileReader(io.BytesIO(sealed)).embedded_signatures[0]
    status = validate_pdf_signature(sig, ValidationContext(trust_roots=[trust]))
    assert status.intact and status.valid and status.coverage.name == "ENTIRE_FILE"
    # Change one byte inside the first content stream (covered by the seal) → the seal is broken.
    i = sealed.index(b"stream", 100) + 40
    tampered = sealed[:i] + bytes([sealed[i] ^ 0x01]) + sealed[i + 1:]
    bad = PdfFileReader(io.BytesIO(tampered), strict=False).embedded_signatures[0]
    st2 = validate_pdf_signature(bad, ValidationContext(trust_roots=[trust]))
    assert not st2.intact
