"""Finished modules that are shown as "Coming soon" until they're switched on (user decision 2026-12-03).

Nothing is removed: the code stays, this only decides what staff can see and use.
Switched in the app: Settings → Modules (only people with users.can_switch_modules). Saved in app_settings ("modules"),
works for everyone straight away, no deploy. Until someone uses a switch, the env var MODULES decides:

    MODULES=new_contract,own_signing     two modules on
    MODULES=all                          everything on
    MODULES=                             (empty / not set) everything new is "Coming soon"

Once a switch has been used, the saved choice wins and MODULES is ignored.
The frontend gets the list with the signed-in user (/api/auth/me).
Full list of what each module contains: ROADMAP.md → "Coming soon modules". Keep both in sync with
frontend/src/api/modules.ts.

Always visible (user decision 2026-12-03): the whole Templates page with everything migrated from PandaDoc — document
templates, folders, content library, forms, archived. Open to look; organising works; editing needs "editor".
Links that were already sent to signers (/api/sign/…, /api/verify/…) always keep working, whatever is switched off.
"""
from fastapi import HTTPException

from app.config import settings
from app.services import settings_service
from app.utils import seal

# module → modules it can't work without
MODULES: dict[str, tuple[str, ...]] = {
    "new_contract": (),                                 # the New contract button/page + Duplicate contract
    "own_signing": (),                                  # Living High signing (replaces Documenso) for new contracts
    "editor": (),                                       # create + change document templates and content blocks
    "editor_sending": ("new_contract", "editor", "own_signing"),  # contracts made from editor templates
}


SETTING = "modules"  # app_settings key; "" = all off, missing = use the env var


def enabled() -> list[str]:
    """Modules that are on. One that needs another module only counts when that one is on too."""
    saved = settings_service.get(SETTING)
    wanted = {m.strip().lower() for m in (settings.modules if saved is None else saved).split(",") if m.strip()}
    if "all" in wanted:
        return list(MODULES)
    return [m for m, needs in MODULES.items() if m in wanted and all(n in wanted for n in needs)]


def is_on(module: str) -> bool:
    return module in enabled()


def after_switch(module: str, on: bool) -> list[str]:
    """The list after using one switch. On also turns on what it needs; off also turns off what needs it."""
    now = set(enabled())
    if on:
        now |= {module, *MODULES[module]}
    else:
        now -= {module, *(m for m, needs in MODULES.items() if module in needs)}
    return [m for m in MODULES if m in now]


async def switch(module: str, on: bool, *, by: str) -> None:
    await settings_service.update({SETTING: ",".join(after_switch(module, on))}, by=by)


def warning(module: str) -> str | None:
    """Why a module isn't ready for real tenants yet (shown next to its switch; it can still be turned on)."""
    notes = []
    if module in ("own_signing", "editor_sending") and not seal.is_configured():
        notes.append("The seal certificate isn't set up on the server, so signed PDFs won't be sealed.")
    if module == "editor_sending":  # remove when fixed (ROADMAP "Found in code review")
        notes.append("Known problems: “masked” answers are visible to the other people, and a document can be "
                     "changed after it was approved.")
    return " ".join(notes) or None


def switches() -> list[dict]:
    """Settings → Modules."""
    on = enabled()
    return [{"key": m, "on": m in on, "needs": list(needs), "warning": warning(m)} for m, needs in MODULES.items()]


def require(module: str):
    """FastAPI dependency: refuse the request while the module is "Coming soon"."""
    if module not in MODULES:
        raise RuntimeError(f"Unknown module {module}")

    async def check() -> None:
        if not is_on(module):
            raise HTTPException(status_code=403, detail="This part of the app is coming soon.")

    return check
