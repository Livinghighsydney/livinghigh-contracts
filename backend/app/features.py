"""Feature switches inside the template editor and New contract (user decision 2026-12-07).

Finer than app/modules.py: a module is a whole part of the app; a feature is one panel, block, setting or button in it.
Hidden features stay in the code — the team sees them greyed out as "In development".
Only people with users.can_switch_modules change them (the "Features" button in the editor and in New contract).
Saved in app_settings "features_off" (comma list of the features that are hidden). Missing/empty = everything shown,
so nothing changes until someone uses a switch. Keep the keys in sync with frontend/src/api/features.ts.
"""
from app.services import settings_service

SETTING = "features_off"

KEYS: tuple[str, ...] = (
    # editor panels
    "panel.blocks", "panel.roles", "panel.fields", "panel.library", "panel.variables", "panel.design",
    "panel.workflow", "panel.attachments", "panel.automations", "panel.pricing",
    # blocks
    "block.text", "block.h1", "block.h2", "block.h3", "block.bullets", "block.numbers", "block.table", "block.quote",
    "block.divider", "block.pricing", "block.pagebreak", "block.image", "block.video", "block.columns", "block.toc",
    "block.signature",
    # editor extras
    "editor.add_pages", "editor.cover_page", "editor.upload_pages", "editor.preview", "editor.manage",
    # Manage → settings
    "manage.signing_order", "manage.approval", "manage.redirect", "manage.permissions",
    # New contract
    "contract.cc", "contract.more_tenants", "contract.review_edit", "contract.email", "contract.sign_now",
    # access
    "access.member_templates",
)

# Off unless switched on (they give more access than before). Everything else starts on.
OFF_BY_DEFAULT = {"access.member_templates"}


def off() -> list[str]:
    saved = settings_service.get(SETTING)
    if saved is None:
        return sorted(OFF_BY_DEFAULT)
    return [k for k in saved.split(",") if k in KEYS]


def is_on(key: str) -> bool:
    return key not in off()


async def set_off(keys: list[str], *, by: str) -> list[str]:
    clean = [k for k in KEYS if k in set(keys)]
    await settings_service.update({SETTING: ",".join(clean)}, by=by)
    return clean
