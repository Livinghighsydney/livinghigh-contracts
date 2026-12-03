"""Import the PandaDoc backup into our app through its own API (ROADMAP 14.10). Safe to run again:
docs/pandadoc_backup/import_map.json remembers what was created, so a re-run updates instead of duplicating.

  cd backend && TEST_EMAIL=… TEST_PW=… .venv/Scripts/python tools/pandadoc/import_templates.py [--only <pandadoc id>]

1. same folders/subfolders (folder_tree.json)        2. every template with the same name, in the same folder
3. content from PandaDoc's export (convert.py), pictures uploaded to our storage
4. roles (staff = PandaDoc "document sender" role), custom variables
5. archived PandaDoc templates → imported and archived       6. report → docs/pandadoc_backup/import_report.json
Fields are placed by place_fields.py (separate step, after the layout check).
"""
from __future__ import annotations

import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from convert import convert  # noqa: E402
from convert_native import convert as convert_native  # noqa: E402

BACKUP = Path(__file__).resolve().parents[3] / "docs" / "pandadoc_backup"
API = os.environ.get("API", "http://localhost:8000")
MAP_FILE = BACKUP / "import_map.json"
ROLE_COLORS = ["#f97316", "#7c3aed", "#0ea5e9", "#16a34a", "#db2777", "#ca8a04", "#4f46e5", "#0d9488"]
AUTO_PARTS = {"FirstName", "LastName", "Email", "Phone", "Company"}
SYSTEM_VARS = {"Document.CreatedDate", "Document.ExpirationDate", "Document.RefNumber", "Document.SentDate", "Document.SeqNumber",
               "Document.Value", "Document.Name", "Sender.FirstName", "Sender.LastName", "Sender.Email", "Sender.Company"}

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def call(method, path, body=None, raw_body=None, content_type="application/json"):
    data = raw_body if raw_body is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method, headers={"Content-Type": content_type})
    try:
        out = opener.open(req, timeout=180).read()
        return json.loads(out) if out else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path} → {e.code} {e.read()[:300].decode('utf-8', 'replace')}") from None


def upload(template_id, name, data):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
    return call("POST", f"/api/templates/{template_id}/assets", raw_body=body, content_type=f"multipart/form-data; boundary={boundary}")


def load_map():
    return json.loads(MAP_FILE.read_text(encoding="utf-8")) if MAP_FILE.exists() else {"folders": {}, "templates": {}}


def save_map(m):
    MAP_FILE.write_text(json.dumps(m, indent=1), encoding="utf-8")


def roles_from(details):
    roles = []
    for i, r in enumerate(sorted(details.get("roles") or [], key=lambda r: int(r.get("signing_order") or 99))):
        staff = ((r.get("preassigned_person") or {}).get("type") == "document sender")
        roles.append({"id": r["id"], "name": r.get("name") or f"Role {i + 1}",
                      "color": "#f97316" if staff else ROLE_COLORS[1 + (i % (len(ROLE_COLORS) - 1))],
                      "kind": "staff" if staff else "signer", "order": int(r.get("signing_order") or i + 1)})
    return roles or [{"id": "tenant", "name": "Tenant", "color": "#7c3aed", "kind": "signer", "order": 1}]


def custom_variables(details, roles):
    names = {r["name"].replace(" ", "") for r in roles}
    out = []
    for t in details.get("tokens") or []:
        n = t.get("name") or ""
        who, _, part = n.partition(".")
        if n in SYSTEM_VARS or (part in AUTO_PARTS and who in names):
            continue
        out.append({"name": n, "value": str(t.get("value") or "")})
    return out


def fetch_pdf_pages(folder: Path) -> None:
    """Uploaded-PDF pages: save PandaDoc's page pictures next to the capture (their links expire after a day)."""
    import re as _re
    doc = json.loads((folder / "editor" / "document.json").read_text(encoding="utf-8"))
    for pdf in (doc.get("pdfDocs") or {}).values():
        for pid, pg in (pdf.get("pages") or {}).items():
            dest = folder / "editor" / "pdfpages" / f"{pid}.jpg"
            if dest.exists() or not pg.get("source"):
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                dest.write_bytes(urllib.request.urlopen(pg["source"], timeout=60).read())
            except Exception as e:  # expired link → converter falls back to the export
                print("   page picture not available:", str(e)[:80])


def swap_assets(node, urls):
    if isinstance(node, dict):
        if node.get("type") == "image" and str(node.get("attrs", {}).get("src", "")).startswith("asset:"):
            node["attrs"]["src"] = urls.get(node["attrs"]["src"], "")
        for v in node.get("content", []) or []:
            swap_assets(v, urls)


def main():
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    call("POST", "/api/auth/login", {"email": os.environ["TEST_EMAIL"], "password": os.environ["TEST_PW"]})
    m = load_map()
    tree = json.loads((BACKUP / "folder_tree.json").read_text(encoding="utf-8"))["tree"]
    summary = json.loads((BACKUP / "summary.json").read_text(encoding="utf-8"))

    # 1. folders (depth-first list → parent = last folder one level up)
    folder_of_template, stack = {}, []
    for node in tree:
        stack = stack[: node["depth"]]
        parent = stack[-1] if stack else None
        if node["uuid"] not in m["folders"]:
            f = call("POST", "/api/folders/", {"section": "templates", "name": node["name"], "parent_id": parent})
            m["folders"][node["uuid"]] = f["id"]
            save_map(m)
        stack.append(m["folders"][node["uuid"]])
        for t in node["templates"]:
            folder_of_template[t["id"]] = m["folders"][node["uuid"]]
    print("folders:", len(m["folders"]))

    report = json.loads((BACKUP / "import_report.json").read_text(encoding="utf-8")) if (BACKUP / "import_report.json").exists() else {}
    for pd_id, info in summary.items():
        if only and pd_id != only:
            continue
        folder = BACKUP / "templates" / pd_id
        details = json.loads((folder / "details.json").read_text(encoding="utf-8"))
        name = details.get("name") or info["name"]
        entry = {"name": name, "kind": info["kind"], "folder": folder_of_template.get(pd_id), "status": "", "warnings": []}
        try:
            our = m["templates"].get(pd_id)
            if not our:
                our = call("POST", "/api/templates/blank", {"name": name, "folder_id": folder_of_template.get(pd_id)})["id"]
                m["templates"][pd_id] = our
                save_map(m)
            roles = roles_from(details)
            docx = (folder / "doc" / "document.docx").exists()
            # PandaDoc's editor data (pd_capture.py + pd_geometry.py) is preferred: it has every field + position.
            native = (folder / "editor" / "document.json").exists() and (folder / "editor" / "geometry.json").exists()
            native = native or ((folder / "editor" / "document.json").exists() and not docx)
            if docx or native:
                res = None
                if native:
                    fetch_pdf_pages(folder)
                    res = convert_native(folder)
                    if docx and any("uploaded-PDF page" in w and "skipped" in w for w in res["warnings"]):
                        res, native = None, False  # PDF page pictures unavailable → keep the export version
                if res is None:
                    res = convert(folder)
                urls = {}
                for a in res["assets"]:
                    urls[a["key"]] = upload(our, a["name"], a["data"])["url"]
                swap_assets(res["content"], urls)
                content, page = res["content"], res["page_settings"]
                entry["warnings"] = res["warnings"]
                entry["status"] = "converted (from editor)" if native else "converted"
            else:
                content = {"type": "doc", "content": [{"type": "section", "content": [
                    {"type": "paragraph", "content": [{"type": "text", "text": "This template had never been sent in PandaDoc, so its layout could not be exported. Rebuild it here from the PandaDoc template (fields and roles are set)."}]}]}]}
                page = {"size": "A4", "orientation": "portrait", "margins": {"top": 20, "right": 20, "bottom": 20, "left": 20}}
                entry["status"] = "no document — needs rebuilding"
            page["roles"] = roles
            variables = custom_variables(details, roles)
            if variables:
                page["variables"] = variables
            current = call("GET", f"/api/templates/{our}/document")
            call("PUT", f"/api/templates/{our}/document", {"content": content, "page_settings": page, "base_updated_at": current["updated_at"]})
            if info["kind"] == "archived":
                call("POST", f"/api/templates/{our}/archive")
            entry["id"] = our
        except Exception as e:  # keep going; the report shows what failed
            entry["status"] = f"FAILED: {e}"
        report[pd_id] = entry
        (BACKUP / "import_report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")
        print(f"{entry['status'][:40]:<40} {name}")
    done = sum(1 for e in report.values() if e["status"] == "converted")
    print(f"converted {done} / {len(report)}")


if __name__ == "__main__":
    main()
