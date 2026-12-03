"""Copy the migrated PandaDoc data from the dev database to the live one (ROADMAP "Coming soon modules" → going live).

  cd backend && .venv/Scripts/python tools/pandadoc/copy_to_live.py            dry run: only counts, writes nothing
                                                                   --files     copy the pictures in storage (dev/… → …)
                                                                   --data      insert the rows (one transaction)

Only what the import created (import_map.json, content_library_map.json) — never test templates, contracts or people.
Insert only: rows that already exist in live are left alone, so it's safe to run again. Run --files before --data.
"""
import asyncio
import json
import re
import sys
from pathlib import Path

import asyncpg
import httpx
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[3]
BACKUP = ROOT / "docs" / "pandadoc_backup"
ENV = dotenv_values(ROOT / ".env")
ASSET_URL = re.compile(r"/api/assets/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})")


def live_key(key: str) -> str:
    assert key.startswith("dev/"), "unexpected storage key"
    return key[4:]


async def connect(name: str):
    return await asyncpg.connect(re.sub(r"\?.*", "", ENV[name]), ssl="require")


async def read_dev():
    imp = json.loads((BACKUP / "import_map.json").read_text(encoding="utf-8"))
    lib = json.loads((BACKUP / "content_library_map.json").read_text(encoding="utf-8"))
    source = {ours: pid for m in (imp["folders"], imp["templates"], lib) for pid, ours in m.items()}
    c = await connect("DATABASE_URL_DEV")
    async with c.transaction(readonly=True, isolation="repeatable_read"):
        async def rows(table, ids):
            return [dict(r) for r in await c.fetch(f"SELECT * FROM {table} WHERE id = ANY($1::uuid[])", list(ids))]
        data = {"folders": await rows("folders", imp["folders"].values()),
                "templates": await rows("templates", imp["templates"].values()),
                "content_items": await rows("content_items", lib.values())}
        used = set()
        for t in data["templates"] + data["content_items"]:
            used |= set(ASSET_URL.findall(t["content"])) | set(ASSET_URL.findall(t.get("page_settings") or ""))
        data["template_assets"] = await rows("template_assets", used)
    await c.close()
    for table in ("folders", "templates", "content_items"):
        for r in data[table]:
            r["source_id"] = source[str(r["id"])]
    for a in data["template_assets"]:
        a["dev_key"], a["storage_key"] = a["storage_key"], live_key(a["storage_key"])
    missing = {"templates": len(imp["templates"]) - len(data["templates"]), "folders": len(imp["folders"]) - len(data["folders"]),
               "content_items": len(lib) - len(data["content_items"]), "pictures": len(used) - len(data["template_assets"])}
    return data, missing


async def copy_files(assets):
    base = f"{ENV['SUPABASE_URL']}/storage/v1/object"
    head = {"Authorization": f"Bearer {ENV['SUPABASE_SERVICE_KEY']}", "apikey": ENV["SUPABASE_SERVICE_KEY"]}
    bucket = ENV.get("SUPABASE_STORAGE_BUCKET") or "contracts"
    sem, result = asyncio.Semaphore(8), {"copied": 0, "already there": 0, "failed": 0}
    async with httpx.AsyncClient(timeout=60, headers=head) as http:
        async def one(a):
            async with sem:
                r = await http.post(f"{base}/copy", json={"bucketId": bucket, "sourceKey": a["dev_key"], "destinationKey": a["storage_key"]})
                if r.status_code == 200:
                    result["copied"] += 1
                elif "exist" in r.text.lower() and "not" not in r.text.lower():
                    result["already there"] += 1
                else:
                    result["failed"] += 1
                    print("failed", a["id"], r.status_code, r.text[:120])
        await asyncio.gather(*(one(a) for a in assets))
    print("pictures:", result)
    return not result["failed"]


async def main():
    data, missing = await read_dev()
    print("to copy:", {k: len(v) for k, v in data.items()}, "· archived templates:", sum(bool(t["archived_at"]) for t in data["templates"]))
    print("in the import map but not in dev:", missing)
    live = await connect("DATABASE_URL")
    try:
        ids = {str(f["id"]) for f in data["folders"]}
        print("in a folder that isn't copied:", sum(1 for r in data["templates"] + data["content_items"] if r["folder_id"] and str(r["folder_id"]) not in ids))
        print("test names:", [r["name"] for r in data["templates"] + data["content_items"] if r["name"].lower().startswith("zz") or "claude" in r["name"].lower()])
        print("linked to Documenso:", sum(bool(t["documenso_template_id"]) for t in data["templates"]), "· kinds:", {t["kind"] for t in data["templates"]}, "· engines:", {t["engine"] for t in data["templates"]})
        print("template keys taken in live:", await live.fetchval("SELECT count(*) FROM templates WHERE template_key = ANY($1) AND NOT id = ANY($2::uuid[])", [t["template_key"] for t in data["templates"]], [t["id"] for t in data["templates"]]))
        for table, rows in data.items():
            cols = {r[0] for r in await live.fetch("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1", table)}
            extra = set(rows[0]) - cols - {"dev_key"}
            print(f"live {table}: {await live.fetchval(f'SELECT count(*) FROM {table}')} rows, columns missing: {sorted(extra) or 'none'}")
        if "--files" in sys.argv and not await copy_files(data["template_assets"]):
            sys.exit("Some pictures failed — run again before --data.")
        if "--data" in sys.argv:
            async with live.transaction():
                for table, rows in data.items():
                    cols = [c for c in rows[0] if c != "dev_key"]
                    sql = (f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join(f'${i + 1}' for i in range(len(cols)))}) ON CONFLICT (id) DO NOTHING")
                    await live.executemany(sql, [[r[c] for c in cols] for r in rows])
            for table, rows in data.items():
                n = await live.fetchval(f"SELECT count(*) FROM {table} WHERE id = ANY($1::uuid[])", [r["id"] for r in rows])
                print(f"live {table}: {n} of {len(rows)} present")
    finally:
        await live.close()


if __name__ == "__main__":
    asyncio.run(main())
