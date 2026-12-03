"""Error alerts (no personal data, not too many), automations and the checks on public forms — no database."""
import logging
import sys
from types import SimpleNamespace

import pytest

from app.services import alert_service, form_service, library_service


def _record(msg, args=(), exc=None):
    return logging.LogRecord("app.services.x", logging.ERROR, "x.py", 10, msg, args, exc)


def test_alert_has_no_personal_data():
    try:
        raise ValueError("jane@private.example is not valid")
    except ValueError:
        rec = _record("Finalising contract %s failed", ("secret-id",), sys.exc_info())
    key, text = alert_service.describe(rec)
    assert "ValueError" in text and "Finalising contract %s failed" in text and "test_alerts_forms.py" in text
    assert "private.example" not in text + key and "secret-id" not in text + key


def test_alerts_are_limited(monkeypatch):
    monkeypatch.setattr(alert_service, "_last", {})
    monkeypatch.setattr(alert_service, "_sent", [])
    assert alert_service.allowed("a", 1000) and not alert_service.allowed("a", 1000 + 3599)
    assert alert_service.allowed("a", 1000 + 3600)
    assert sum(alert_service.allowed(f"k{i}", 5000) for i in range(50)) == 18  # 20 a day in total


def test_automations_are_checked():
    rules = library_service._check_automations([
        {"id": "1", "when": "completed", "action": "email_copy", "emails": ["A@x.example", "a@x.example", "nope"]},
        {"id": "2", "when": "viewed", "action": "email_copy", "emails": ["a@x.example"]},  # no signed copy yet
        {"id": "3", "when": "deleted", "action": "notify", "emails": []},
    ])
    assert rules == [{"id": "1", "when": "completed", "action": "email_copy", "emails": ["a@x.example"]}]


def _template(**wf):
    return SimpleNamespace(
        page_settings={"workflow": wf, "roles": [{"id": "op", "name": "Operator", "kind": "staff", "order": 1},
                                                 {"id": "t", "name": "Tenant", "kind": "signer", "order": 2},
                                                 {"id": "g", "name": "Guarantor", "kind": "signer", "order": 3}]},
        content={"content": [{"type": "section", "attrs": {"fields": [{"id": "s", "type": "signature", "role": "t"}]}}]})


def test_form_needs_everyone_else():
    with pytest.raises(form_service.FormError, match="Guarantor"):
        form_service.check(_template(), "t", [])
    ok = form_service.check(_template(), "t", [{"role_id": "g", "name": "Sam", "email": "Sam@x.example"}])
    assert ok == [{"role_id": "g", "name": "Sam", "email": "sam@x.example"}]  # Operator empty = the form's owner
    with pytest.raises(form_service.FormError, match="no boxes"):
        form_service.check(_template(), "g", [])
    with pytest.raises(form_service.FormError, match="which role"):
        form_service.check(_template(), "op", [])
    with pytest.raises(form_service.FormError, match="approval"):
        form_service.check(_template(approvalRequired=True), "t", [])


def test_form_start_is_limited(monkeypatch):
    monkeypatch.setattr(form_service, "_hits", form_service.defaultdict(list))
    for _ in range(3):
        form_service._limit("email|a", 3, 900)
    with pytest.raises(form_service.FormError, match="Too many"):
        form_service._limit("email|a", 3, 900)
