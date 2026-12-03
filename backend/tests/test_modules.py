"""'Coming soon' switches (app/modules.py): off = hidden + refused, on = works, nothing deleted."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import modules
from app.config import settings
from app.deps import current_user, template_manager
from app.main import app
from app.services import library_service


@pytest.fixture
def client():
    """Signed-in staff member, no database (the app's start-up isn't run)."""
    user = SimpleNamespace(name="Test", email="t@example.org", role="admin")
    app.dependency_overrides[current_user] = lambda: user
    app.dependency_overrides[template_manager] = lambda: user
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_everything_new_is_off_by_default(monkeypatch):
    monkeypatch.setattr(settings, "modules", "")
    assert modules.enabled() == []


def test_switching_on(monkeypatch):
    monkeypatch.setattr(settings, "modules", "all")
    assert modules.enabled() == list(modules.MODULES)
    monkeypatch.setattr(settings, "modules", " Editor , own_signing, typo")
    assert modules.enabled() == ["own_signing", "editor"]
    # needs New contract, the editor AND our signing → stays off until all are on
    monkeypatch.setattr(settings, "modules", "editor_sending,own_signing,editor")
    assert not modules.is_on("editor_sending")
    monkeypatch.setattr(settings, "modules", "editor_sending,own_signing,editor,new_contract")
    assert modules.is_on("editor_sending")


ID = "11111111-1111-1111-1111-111111111111"


@pytest.mark.parametrize("method,path", [
    ("POST", "/api/content-items/"), ("POST", "/api/templates/blank"), ("PUT", f"/api/templates/{ID}/document"),
    ("GET", f"/api/templates/{ID}/attachments"), ("GET", "/api/design-themes"), ("POST", f"/api/templates/{ID}/assets"),
    ("POST", f"/api/templates/{ID}/engine"), ("POST", "/api/contracts/"), ("POST", "/api/contracts/document"),
    ("GET", f"/api/contracts/{ID}/document"), ("PUT", f"/api/contracts/{ID}/document"), ("PATCH", f"/api/contracts/{ID}/draft"),
    ("POST", f"/api/contracts/{ID}/approval/request"), ("POST", f"/api/contracts/{ID}/approval"),
    ("POST", f"/api/contracts/{ID}/suggestions/x/resolve"), ("GET", f"/api/contracts/{ID}/preview.pdf"),
])
def test_hidden_modules_are_refused(client, monkeypatch, method, path):
    monkeypatch.setattr(settings, "modules", "")
    r = client.request(method, path)
    assert r.status_code == 403 and "coming soon" in r.json()["detail"].lower()


def test_document_templates_can_always_be_seen(client, monkeypatch):
    def tmpl(kind):
        return SimpleNamespace(id=ID, name=kind, template_key=kind, description="", documenso_template_id=None, pdf_storage_key=None,
                               fields_json=[], recipient_map={}, engine="own", kind=kind, folder_id=None, archived_at=None,
                               is_active=True, created_by="x", created_at="2026-12-03T00:00:00Z", updated_at=None, content={})

    async def fake(archived=False):
        return [tmpl("pdf"), tmpl("document")]
    monkeypatch.setattr(library_service, "list_templates", fake)
    async def one(template_id):
        return SimpleNamespace(**{**vars(tmpl("document")), "page_settings": {}, "document_saved_at": "2026-12-03T00:00:00Z"})

    async def folders(section):
        return []
    monkeypatch.setattr(library_service, "get_document", one)
    monkeypatch.setattr(library_service, "list_folders", folders)
    monkeypatch.setattr(settings, "modules", "")
    assert [t["kind"] for t in client.get("/api/templates/").json()] == ["pdf", "document"]
    assert client.get(f"/api/templates/{ID}/document").status_code == 200
    assert client.get("/api/folders/?section=templates").status_code == 200


def test_content_blocks_can_be_seen_and_organised_but_not_edited(client, monkeypatch):
    monkeypatch.setattr(settings, "modules", "")

    async def items(archived=False):
        return []
    monkeypatch.setattr(library_service, "list_content_items", items)
    assert client.get("/api/content-items/").status_code == 200
    assert client.patch(f"/api/content-items/{ID}", json={"content": {"type": "doc", "content": []}}).status_code == 403
