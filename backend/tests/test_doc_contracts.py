"""Editor-template contracts (ROADMAP 14.8): field mapping, conditions, pricing total, variables — pure logic."""
from datetime import datetime, timezone
from types import SimpleNamespace

from app.services import doc_contract_service as doc
from app.services import field_rules


def _fields():
    return [
        {"id": "c1", "type": "dropdown", "role": "tenant", "options": ["Yes", "No"], "required": True},
        {"id": "c2", "type": "dropdown", "role": "tenant", "options": ["Yes", "No"], "required": True,
         "showIf": {"field": "c1", "value": "Yes"}},
        {"id": "t1", "type": "checkbox", "role": "tenant", "required": True},
        {"id": "t2", "type": "text", "role": "tenant", "showIf": {"field": "t1", "value": "true"}, "required": True},
        {"id": "d1", "type": "date", "role": "tenant", "required": True},
        {"id": "s1", "type": "signature", "role": "operator", "required": True},
        {"id": "f1", "type": "file", "role": "tenant", "maxFiles": 2},
    ]


def test_engine_field_types_and_conditions():
    by_id = {f["id"]: f for f in _fields()}
    out = {f["id"]: doc.engine_field(f, by_id) for f in _fields()}
    assert out["c1"]["type"] == "DROPDOWN" and out["s1"]["type"] == "SIGNATURE" and out["f1"]["type"] == "ATTACHMENT"
    assert out["d1"]["type"] == "TEXT" and out["d1"]["dateInput"] is True
    assert out["t1"]["type"] == "CHECKBOX" and out["t1"]["tickOnly"] is True
    assert out["c2"]["showIf"] == {"field": "c1", "equals": "Yes"}
    assert out["t2"]["showIf"] == {"field": "t1", "equals": True}  # checkbox condition becomes a real tick
    # the engine's own rules work on the mapped fields
    tenant = [f for f in out.values() if f["roleId"] == "tenant"]
    assert field_rules.is_visible(out["c2"], {"c1": "No"}) is False
    missing = field_rules.missing(tenant, {"c1": "No", "t1": True, "d1": "15/01/2027"})
    assert missing == [field_rules.label(out["t2"])]  # c2 hidden; t2 shown because the box is ticked
    assert field_rules.clean_value(out["d1"], "15/01/2027") == "15/01/2027"


def test_pricing_total_matches_editor_maths():
    content = {"type": "doc", "content": [{"type": "section", "content": [{"type": "pricingTable", "attrs": {"data": {
        "rows": [{"kind": "item", "price": "100", "qty": "2", "tax": {"value": "10", "type": "percent"}},
                 {"kind": "section", "name": "Extras"},
                 {"kind": "item", "price": "50", "qty": "1", "discount": {"value": "5", "type": "flat"}}],
        "summary": [{"kind": "discount", "value": "10", "type": "percent"}]}}}]}]}
    # rows: 200 + 10% = 220; 50 − 5 = 45 → 265; summary −10% → 238.50
    assert doc.pricing_total(content) == 238.5


def test_variable_values_people_system_custom():
    c = SimpleNamespace(doc={"content": {"type": "doc", "content": []}, "page_settings": {"workflow": {"expiryDays": 14}}},
                        title="Lodgers Agreement", created_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
                        sent_at=datetime(2026, 12, 2, tzinfo=timezone.utc), reference="LH-20261202-ABC123",
                        created_by="Jane Staff", variables={"Weekly.Rent": "$250", "Empty": " "})
    people = [SimpleNamespace(role_name="Tenant", name="Alex Smith", email="alex@example.org"),
              SimpleNamespace(role_name="2nd Occupant", name="Sam", email="sam@example.org")]
    v = doc.variable_values(c, people)
    assert v["Tenant.FirstName"] == "Alex" and v["Tenant.LastName"] == "Smith" and v["2ndOccupant.Email"] == "sam@example.org"
    assert v["Document.RefNumber"] == "LH-20261202-ABC123" and v["Document.Name"] == "Lodgers Agreement"
    assert v["Weekly.Rent"] == "$250" and "Empty" not in v
    assert v["Document.ExpirationDate"] == "16/12/2026"  # sent + 14 days (Sydney date)


def test_automatic_variables():
    assert doc.is_automatic("Document.CreatedDate", [])
    assert doc.is_automatic("Tenant.FirstName", ["Tenant"])
    assert doc.is_automatic("2ndOccupant.Email", ["2nd Occupant"])
    assert not doc.is_automatic("Tenant.Outstanding", ["Tenant"])
