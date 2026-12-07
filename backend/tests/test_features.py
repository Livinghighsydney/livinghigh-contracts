"""Feature switches in the editor / New contract (app/features.py)."""
from types import SimpleNamespace

from app import features
from app.models.user import Role
from app.services import auth_service, settings_service


def _saved(monkeypatch, value):
    monkeypatch.setattr(settings_service, "get", lambda key: value if key == features.SETTING else None)


def test_default_everything_shown_but_member_editing_off(monkeypatch):
    _saved(monkeypatch, None)
    assert features.off() == ["access.member_templates"]
    assert features.is_on("panel.design")


def test_saved_list_ignores_unknown_keys(monkeypatch):
    _saved(monkeypatch, "panel.design,typo,block.video")
    assert features.off() == ["panel.design", "block.video"]
    _saved(monkeypatch, "")
    assert features.off() == []


def test_members_edit_templates_only_when_switched_on(monkeypatch):
    member = SimpleNamespace(role=Role.MEMBER)
    _saved(monkeypatch, None)
    assert not auth_service.can_manage_templates(member)
    _saved(monkeypatch, "")
    assert auth_service.can_manage_templates(member)
    assert not auth_service.can_manage_team(member)  # still can't approve
