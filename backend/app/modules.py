"""Finished modules that are shown as "Coming soon" until they're switched on (user decision 2026-12-03).

Nothing is removed: the code stays, this only decides what staff can see and use.
Switch on with the env var MODULES (Railway → Variables), comma separated, e.g.

    MODULES=new_contract,own_signing     two modules on
    MODULES=all                          everything on (local development)
    MODULES=                             (empty / not set) everything new is "Coming soon"

The frontend gets the list with the signed-in user (/api/auth/me) — no frontend deploy needed to switch a module on.
Full list of what each module contains: ROADMAP.md → "Coming soon modules". Keep both in sync with
frontend/src/api/modules.ts.

Always visible (user decision 2026-12-03): the whole Templates page with everything migrated from PandaDoc — document
templates, folders, content library, forms, archived. Open to look; organising works; editing needs "editor".
Links that were already sent to signers (/api/sign/…, /api/verify/…) always keep working, whatever is switched off.
"""
from fastapi import HTTPException

from app.config import settings

# module → modules it can't work without
MODULES: dict[str, tuple[str, ...]] = {
    "new_contract": (),                                 # the New contract button/page + Duplicate contract
    "own_signing": (),                                  # Living High signing (replaces Documenso) for new contracts
    "editor": (),                                       # create + change document templates and content blocks
    "editor_sending": ("new_contract", "editor", "own_signing"),  # contracts made from editor templates
}


def enabled() -> list[str]:
    """Modules that are on. One that needs another module only counts when that one is on too."""
    wanted = {m.strip().lower() for m in settings.modules.split(",") if m.strip()}
    if "all" in wanted:
        return list(MODULES)
    return [m for m, needs in MODULES.items() if m in wanted and all(n in wanted for n in needs)]


def is_on(module: str) -> bool:
    return module in enabled()


def require(module: str):
    """FastAPI dependency: refuse the request while the module is "Coming soon"."""
    if module not in MODULES:
        raise RuntimeError(f"Unknown module {module}")

    async def check() -> None:
        if not is_on(module):
            raise HTTPException(status_code=403, detail="This part of the app is coming soon.")

    return check
