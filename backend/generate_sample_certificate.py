"""Preview our Certificate of Completion + Audit Log with FAKE data (no database, no network).

    python generate_sample_certificate.py [out_dir]

Writes sample-certificate.pdf and sample-audit-log.pdf. Uses example.com emails and
documentation IP addresses (203.0.113.x) — no real people.
"""
import hashlib
import io
import math
import sys
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from app.utils.reference import make_reference
from app.services.certificate_pdf import (
    SYDNEY, Attachment, AuditEvent, CertificateData, Signer, build_audit_log, build_certificate,
)

FONTS = Path(__file__).parent / "app" / "assets" / "fonts"


def drawn_signature() -> bytes:
    """Pen-like strokes (a big "J" + cursive loops + underline), like one drawn on a phone."""
    W, H, k = 600, 200, 3
    img = Image.new("RGBA", (W * k, H * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    ink = (22, 38, 82, 255)

    def stroke(points, width):
        d.line([(x * k, y * k) for x, y in points], fill=ink, width=width * k, joint="curve")

    # "J": top bar, down stroke, bottom hook
    stroke([(60 + i, 40 - 0.02 * i * i) for i in range(0, 90, 2)], 4)
    stroke([(118 - 0.15 * t + 10 * math.sin(t / 40), 40 + t) for t in range(0, 130, 2)]
           + [(105 - 38 * math.sin(a / 20), 170 - 30 * (1 - math.cos(a / 20))) for a in range(0, 63, 2)], 4)
    # cursive loops getting smaller
    pts = []
    for i in range(900):
        t = i / 899
        amp = 46 * (1 - 0.55 * t)
        x = 140 + t * 400 + 17 * math.cos(t * 2 * math.pi * 7.5)
        y = 120 - amp * (0.5 + 0.5 * math.sin(t * 2 * math.pi * 7.5 - math.pi / 2)) + 8 * t
        pts.append((x, y))
    stroke(pts, 4)
    stroke([(170 + i, 158 - 0.06 * i) for i in range(0, 400, 4)], 3)
    img = img.resize((W, H), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def typed_signature(name: str) -> bytes:
    font = ImageFont.truetype(str(FONTS / "DancingScript-SemiBold.ttf"), 110)
    box = font.getbbox(name)
    img = Image.new("RGBA", (box[2] + 40, box[3] + 30), (0, 0, 0, 0))
    ImageDraw.Draw(img).text((20, 5), name, font=font, fill=(22, 38, 82, 255))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def h(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def main(out: Path) -> None:
    t0 = datetime(2026, 11, 30, 15, 6, 12, tzinfo=SYDNEY)
    at = lambda m, s=0: t0 + timedelta(minutes=m, seconds=s)  # noqa: E731
    staff = "Sophia Reyes (staff)"

    signers = [
        Signer(
            name="Jane Smith", email="jane.smith@example.com", role="Tenant 1",
            sent_at=at(0, 5), viewed_at=at(4, 31), signed_at=at(8, 2), consent_at=at(5, 10),
            ip="203.0.113.24", device="iPhone · Safari 19", signature_png=drawn_signature(),
            signature_kind="drawn", signature_id="7F3A-91C2-4D0E", identity_check="Email code confirmed",
        ),
        Signer(
            name="John Lee", email="john.lee@example.com", role="Tenant 2",
            sent_at=at(0, 5), viewed_at=at(56, 3), signed_at=at(59, 40), consent_at=at(56, 50),
            ip="203.0.113.87", device="Windows · Chrome 142", signature_png=typed_signature("John Lee"),
            signature_kind="typed", signature_id="B21D-0A77-E5F9", identity_check="Email code confirmed",
        ),
    ]
    events = [
        AuditEvent(at(0), "Contract created", "created", staff),
        AuditEvent(at(0, 4), "Contract sent", "sent", staff, ["Original document SHA-256 ab12f0…9e41", "2 signers · signing at the same time"]),
        AuditEvent(at(0, 5), "Signing link emailed – Jane Smith", "email", "Living High", ["To jane.smith@example.com", "Email ID 4f1c9a2e"]),
        AuditEvent(at(0, 6), "Signing link emailed – John Lee", "email", "Living High", ["To john.lee@example.com", "Email ID 8b03d71f"]),
        AuditEvent(at(4, 31), "Opened by Jane Smith", "opened", "Jane Smith", ["IP 203.0.113.24", "iPhone · Safari 19"]),
        AuditEvent(at(4, 58), "Email code confirmed – Jane Smith", "consent", "Jane Smith", ["IP 203.0.113.24"]),
        AuditEvent(at(5, 10), "Agreed to sign electronically – Jane Smith", "consent", "Jane Smith",
                   ["“I agree to sign this document electronically and to receive documents electronically.”"]),
        AuditEvent(at(6, 44), "Live photo added – Jane Smith", "upload", "Jane Smith", ["live-photo-1.jpg · SHA-256 c41e…77a0", "Taken with the phone camera"]),
        AuditEvent(at(7, 20), "Attachment added – Jane Smith", "upload", "Jane Smith", ["passport.pdf · SHA-256 0d9b…12fe"]),
        AuditEvent(at(8, 2), "Signed by Jane Smith", "signed", "Jane Smith", ["IP 203.0.113.24 · iPhone · Safari 19", "Drawn signature · 14 fields completed"]),
        AuditEvent(at(56, 3), "Opened by John Lee", "opened", "John Lee", ["IP 203.0.113.87", "Windows · Chrome 142"]),
        AuditEvent(at(56, 30), "Email code confirmed – John Lee", "consent", "John Lee", ["IP 203.0.113.87"]),
        AuditEvent(at(56, 50), "Agreed to sign electronically – John Lee", "consent", "John Lee",
                   ["“I agree to sign this document electronically and to receive documents electronically.”"]),
        AuditEvent(at(59, 40), "Signed by John Lee", "signed", "John Lee", ["IP 203.0.113.87 · Windows · Chrome 142", "Typed signature · 6 fields completed"]),
        AuditEvent(at(59, 44), "Contract completed", "completed", "Living High", ["Signed PDF sealed", "Signed document SHA-256 9c1e…f0a3"]),
        AuditEvent(at(59, 52), "Signed copy emailed", "email", "Living High", ["To jane.smith@example.com, john.lee@example.com"]),
    ]
    ref = make_reference("6f2a9c1e-4b7d-4e0a-9d51-3c8e2f7a1b64", at(0))
    data = CertificateData(
        reference=ref,
        status="Completed",
        page_count=7,
        created_at=at(0), sent_at=at(0, 4), completed_at=at(59, 44), generated_at=at(59, 45),
        signers=signers, events=events,
        original_sha256=h("original"), signed_sha256=h("signed"), chain_sha256=h("chain"),
        verify_url=f"https://contracts.livinghigh.com.au/verify/{ref}",
        attachments=[
            Attachment("live-photo-1.jpg", "Live photo", "Jane Smith", h("photo")),
            Attachment("passport.pdf", "Attachment", "Jane Smith", h("passport")),
        ],
    )
    out.mkdir(parents=True, exist_ok=True)
    (out / "sample-certificate.pdf").write_bytes(build_certificate(data))
    (out / "sample-audit-log.pdf").write_bytes(build_audit_log(data))
    print("Wrote", out / "sample-certificate.pdf", "and", out / "sample-audit-log.pdf")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("."))
