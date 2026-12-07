from fastapi import APIRouter, Depends, HTTPException
from typing import Literal
from pydantic import BaseModel, EmailStr, Field, field_validator
from app import features, modules
from app.deps import admin_only, current_user, module_switcher
from app.models.user import Role, User
from app.config import settings
from app.services import email_service, live, settings_service

router = APIRouter()


def _view(user: User) -> dict:
    """Workspace settings for the staff app. Never include secrets here."""
    return {
        "sender_name": settings_service.sender_name(),
        "sender_email": settings.email_from,
        "reply_to": settings_service.reply_to(),
        "pdf_reminder_days": settings_service.pdf_reminder_days(),
        "email_configured": email_service.is_configured(),
        "can_edit": user.role == Role.ADMIN,
    }


class EmailSettingsIn(BaseModel):
    """Send only the setting being changed (each row on the Settings page saves on its own)."""
    sender_name: str | None = Field(default=None, min_length=1, max_length=100)
    reply_to: EmailStr | Literal[""] | None = None  # "" = replies go to the sender address
    pdf_reminder_days: int | None = Field(default=None, ge=0, le=30)  # 0 = no reminders

    @field_validator("sender_name")
    @classmethod
    def one_line(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if not v or any(ord(c) < 32 or c in '<>"' for c in v):  # no line breaks / header tricks
            raise ValueError("Use a plain name on one line (no < > or quotes).")
        return v


@router.get("/")
async def get_settings(user: User = Depends(current_user)):
    return _view(user)


@router.patch("/email")
async def update_email_settings(body: EmailSettingsIn, user: User = Depends(admin_only)):
    changes = {}
    if body.sender_name is not None:
        changes["sender_name"] = body.sender_name
    if body.reply_to is not None:
        changes["reply_to"] = str(body.reply_to).lower()
    if body.pdf_reminder_days is not None:
        changes["pdf_reminder_days"] = str(body.pdf_reminder_days)
    await settings_service.update(changes, by=user.email)
    return _view(user)


class ModuleSwitch(BaseModel):
    on: bool


@router.get("/modules")
async def get_modules(user: User = Depends(module_switcher)):
    return modules.switches()


@router.put("/modules/{module}")
async def switch_module(module: str, body: ModuleSwitch, user: User = Depends(module_switcher)):
    """Switch a module on or off for everyone, straight away."""
    if module not in modules.MODULES:
        raise HTTPException(status_code=404, detail="Unknown module")
    await modules.switch(module, body.on, by=user.email)
    live.modules_changed()
    return modules.switches()


class FeaturesOff(BaseModel):
    off: list[str] = Field(default_factory=list, max_length=200)


@router.get("/features")
async def get_features(user: User = Depends(module_switcher)):
    return {"off": features.off()}


@router.put("/features")
async def set_features(body: FeaturesOff, user: User = Depends(module_switcher)):
    """Hide or show features in the editor and New contract for everyone, straight away."""
    unknown = [k for k in body.off if k not in features.KEYS]
    if unknown:
        raise HTTPException(status_code=400, detail="Unknown feature")
    off = await features.set_off(body.off, by=user.email)
    live.modules_changed()
    return {"off": off}
