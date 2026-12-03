"""Import PandaDoc's content library into ours (ROADMAP 14.10). Safe to re-run (content_library_map.json).

  cd backend && TEST_EMAIL=… TEST_PW=… .venv/Scripts/python tools/pandadoc/import_content_library.py

Content comes from PandaDoc's editor (pd_capture.py --library → docs/pandadoc_backup/content_library_editor/<id>/),
roles + field owners from the API backup (content_library/<id>.json). The block keeps its roles inside the saved
document (`roles`), so fields can be matched to the template's roles by name when the block is inserted.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from convert_native import convert  # noqa: E402
from import_templates import BACKUP, call, roles_from, swap_assets, upload  # noqa: E402

MAP = BACKUP / "content_library_map.json"


def main():
    import os
    call("POST", "/api/auth/login", {"email": os.environ["TEST_EMAIL"], "password": os.environ["TEST_PW"]})
    m = json.loads(MAP.read_text(encoding="utf-8")) if MAP.exists() else {}
    items = json.loads((BACKUP / "content_library.json").read_text(encoding="utf-8"))
    report = []
    for it in items:
        pid, name = it["id"], it["name"]
        folder = BACKUP / "content_library_editor" / pid
        details = BACKUP / "content_library" / f"{pid}.json"
        if not (folder / "editor" / "document.json").exists():
            report.append((name, "NOT CAPTURED"))
            print(f"{'NOT CAPTURED':<14} {name}")
            continue
        try:
            ours = m.get(pid)
            if not ours:
                ours = call("POST", "/api/content-items/", {"name": name, "folder_id": None})["id"]
                m[pid] = ours
                MAP.write_text(json.dumps(m, indent=1), encoding="utf-8")
            res = convert(folder, details)
            urls = {a["key"]: upload(ours, a["name"], a["data"])["url"] for a in res["assets"]}
            swap_assets(res["content"], urls)
            content = res["content"]
            content["roles"] = roles_from(json.loads(details.read_text(encoding="utf-8")))
            content["page_settings"] = res["page_settings"]  # PandaDoc page size + margins, so tables fit
            call("PATCH", f"/api/content-items/{ours}", {"content": content})
            nf = sum(len((n.get("attrs") or {}).get("fields", [])) for n in content["content"])
            status = f"ok {nf} fields"
            if res["warnings"]:
                status += " · " + "; ".join(res["warnings"][:3])
        except Exception as e:  # keep going; report shows it
            status = f"FAILED: {e}"
        report.append((name, status))
        print(f"{status[:60]:<60} {name}")
    (BACKUP / "content_library_report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
