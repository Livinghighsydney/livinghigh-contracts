"""Boxes that sit on top of each other in the migrated PandaDoc templates (ROADMAP, 2026-12-05).

  cd backend && .venv/Scripts/python tools/pandadoc/fix_overlaps.py [--live] [--write]     default: dev, dry run

1. "Weeks / Months" choice + two number lists in one spot → the weeks list only shows for "Weeks", the months list for "Months"
   (in PandaDoc's completed documents only the matching list was filled).
2. One-option lists stacked in one spot (bank account, account name) → one list with every option, nothing pre-selected.
   We never decide which account belongs to whom.
Works on what is in that database now (so later edits stay), safe to run again. --write first saves the old rows
to docs/pandadoc_backup/ (git-ignored).
"""
import asyncio
import json
import sys
import time

from copy_to_live import BACKUP, connect

sys.stdout.reconfigure(encoding="utf-8")


def overlap(a: dict, b: dict) -> bool:
    return (min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]) > 0.5 * min(a["w"], b["w"])
            and min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]) > 0.5 * min(a["h"], b["h"]))


def groups(fields: list[dict]) -> list[list[dict]]:
    out, left = [], list(fields)
    while left:
        g = [left.pop(0)]
        for a in g:
            hit = [b for b in left if overlap(a, b)]
            g += hit
            left = [b for b in left if b not in hit]
        if len(g) > 1:
            out.append(g)
    return out


def fix(content: dict) -> tuple[list[str], list[str]]:
    """Changes `content`; returns (what was done, what is left)."""
    done, left = [], []
    sections = [n for n in content.get("content") or [] if (n.get("attrs") or {}).get("fields")]
    used = {f["showIf"]["field"] for n in sections for f in n["attrs"]["fields"] if f.get("showIf")}
    for n in sections:
        fields = n["attrs"]["fields"]
        for g in groups(fields):
            names = [str(f.get("fieldId")) for f in g]
            weeks = [f for f in g if str(f.get("fieldId")).startswith("dropweeks")]
            months = [f for f in g if str(f.get("fieldId")).startswith("dropmonths")]
            unit = [f for f in fields if f.get("type") == "dropdown" and f.get("options") == ["Weeks", "Months"]]
            if len(g) == 2 and all(f.get("showIf") for f in g) and len({f["showIf"]["value"] for f in g}) == 2:
                continue  # never shown together
            if len(g) == 2 and len(weeks) == len(months) == 1:
                if len(unit) == 1 and unit[0].get("role") == weeks[0].get("role") == months[0].get("role"):
                    weeks[0]["showIf"] = {"field": unit[0]["id"], "value": "Weeks"}
                    months[0]["showIf"] = {"field": unit[0]["id"], "value": "Months"}
                    done.append("weeks/months")
                    continue
            elif len(g) == 2 and len(months) == len(unit) == 1 and unit[0] in g:
                # "Lodgers Agreement - Fresh Rooms bank details": the months list was drawn on the choice itself; in PandaDoc it
                # is right of it, on the weeks list ("Dropdown8": 1-4)
                beside = [f for f in fields if f not in g and f.get("type") == "dropdown" and abs(f["y"] - unit[0]["y"]) < 5
                          and f.get("role") == unit[0].get("role") and all(o.isdigit() for o in f.get("options") or ["x"])]
                if len(beside) == 1 and not beside[0].get("showIf") and not months[0].get("showIf"):
                    months[0]["x"] = beside[0]["x"]
                    beside[0]["showIf"] = {"field": unit[0]["id"], "value": "Weeks"}
                    months[0]["showIf"] = {"field": unit[0]["id"], "value": "Months"}
                    done.append("weeks/months (list moved to its place)")
                    continue
            elif (all(f.get("type") == "dropdown" and len(f.get("options") or []) <= 1 and not f.get("showIf") and f["id"] not in used for f in g)
                  and len({f.get("role") for f in g}) == 1):
                options = list(dict.fromkeys(o for f in sorted(g, key=fields.index) for o in f.get("options") or []))
                keep = max(g, key=lambda f: f["w"])
                keep["options"] = options
                keep["required"] = any(f.get("required") for f in g)
                keep.pop("value", None)
                n["attrs"]["fields"] = fields = [f for f in fields if f is keep or f not in g]
                done.append("one list: " + " | ".join(options))
                continue
            left.append(" + ".join(names))
    return done, left


async def main():
    live, write = "--live" in sys.argv, "--write" in sys.argv
    c = await connect("DATABASE_URL" if live else "DATABASE_URL_DEV")
    print("LIVE" if live else "dev", "· WRITING" if write else "· dry run")
    try:
        async with c.transaction(readonly=not write):
            old, total = [], {}
            for table in ("templates", "content_items"):
                for r in await c.fetch(f"SELECT id, name, content FROM {table} WHERE content IS NOT NULL ORDER BY name" + (" FOR UPDATE" if write else "")):
                    content = json.loads(r["content"])
                    if not isinstance(content, dict):
                        continue
                    done, left = fix(content)
                    if done or left:
                        print(f"- {r['name']} [{str(r['id'])[:8]}{', block' if table != 'templates' else ''}]")
                    for d in done:
                        print("    fix :", d)
                        total[d.split(":")[0]] = total.get(d.split(":")[0], 0) + 1
                    for x in left:
                        print("    LEFT:", x)
                        total["left"] = total.get("left", 0) + 1
                    if done:
                        old.append({"table": table, "id": str(r["id"]), "name": r["name"], "content": r["content"]})
                        if write:
                            await c.execute(f"UPDATE {table} SET content = $1::jsonb, updated_at = now() WHERE id = $2", json.dumps(content, ensure_ascii=False), r["id"])
            if write and old:
                p = BACKUP / f"before_fix_overlaps_{'live' if live else 'dev'}_{int(time.time())}.json"
                p.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
                print("old versions saved:", p.name)
            print(len(old), "templates/blocks", "changed" if write else "would change", total)
    finally:
        await c.close()


if __name__ == "__main__":
    asyncio.run(main())
