"""Forms. Staff: /api/forms. Public (no login): /api/form/{token} — name + email → code → signing page."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.config import settings
from app.deps import current_user, template_manager
from app.models.form import Form
from app.models.template import Template
from app.models.user import User
from app.modules import require
from app.services import form_service as svc
from app.services import signing_service
from app.utils.device import request_meta

router = APIRouter()         # staff
public = APIRouter()         # anyone with the link


class _Person(BaseModel):
    role_id: str = Field(max_length=40)
    name: str = Field(default="", max_length=255)
    email: str = Field(default="", max_length=254)


class FormIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    intro: str = Field(default="", max_length=2000)
    template_id: UUID
    role_id: str = Field(max_length=40)
    people: list[_Person] = Field(default=[], max_length=20)
    variables: dict[str, str | None] = {}
    folder_id: UUID | None = None


class FormPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    intro: str | None = Field(default=None, max_length=2000)
    template_id: UUID | None = None
    role_id: str | None = Field(default=None, max_length=40)
    people: list[_Person] | None = Field(default=None, max_length=20)
    variables: dict[str, str | None] | None = None
    folder_id: UUID | None = None
    is_open: bool | None = None


def _err(e: svc.FormError) -> HTTPException:
    return HTTPException(status_code=e.code, detail=str(e))


async def _form(form_id: UUID) -> Form:
    f = await Form.get_or_none(id=form_id)
    if not f:
        raise HTTPException(status_code=404, detail="Form not found")
    return f


async def _dict(f: Form) -> dict:
    t = await Template.get_or_none(id=f.template_id).only("id", "name")
    return svc.form_dict(f, t.name if t else None)


@router.get("/")
async def list_forms(_: User = Depends(current_user)):
    forms = await Form.all()
    names = {t.id: t.name for t in await Template.filter(id__in=[f.template_id for f in forms]).only("id", "name")} if forms else {}
    return [svc.form_dict(f, names.get(f.template_id)) for f in forms]


@router.post("/", status_code=201, dependencies=[Depends(require("forms"))])
async def create_form(body: FormIn, user: User = Depends(template_manager)):
    try:
        return await _dict(await svc.create(user, body.model_dump()))
    except svc.FormError as e:
        raise _err(e)


@router.patch("/{form_id}", dependencies=[Depends(require("forms"))])
async def update_form(form_id: UUID, body: FormPatch, _: User = Depends(template_manager)):
    try:
        return await _dict(await svc.update(await _form(form_id), body.model_dump(exclude_unset=True)))
    except svc.FormError as e:
        raise _err(e)


@router.delete("/{form_id}", status_code=204, dependencies=[Depends(require("forms"))])
async def delete_form(form_id: UUID, _: User = Depends(template_manager)):
    """The link stops working. Contracts made through it stay."""
    await (await _form(form_id)).delete()


# ---------------------------------------------------------------- public
class StartIn(BaseModel):
    name: str = Field(max_length=200)
    email: str = Field(max_length=254)


class VerifyIn(BaseModel):
    ticket: str = Field(max_length=4000)
    code: str = Field(min_length=4, max_length=10)


@public.get("/{token}", dependencies=[Depends(require("forms"))])
async def open_form(token: str):
    try:
        f = await svc.by_token(token)
    except svc.FormError as e:
        raise _err(e)
    return {"name": f.name, "intro": f.intro}


@public.post("/{token}/start", dependencies=[Depends(require("forms"))])
async def start(token: str, body: StartIn, request: Request):
    try:
        f = await svc.by_token(token)
        return {"ticket": await svc.start(f, body.name, body.email, request_meta(request)[0])}
    except svc.FormError as e:
        raise _err(e)


@public.post("/{token}/verify", dependencies=[Depends(require("forms"))])
async def verify(token: str, body: VerifyIn, request: Request, response: Response):
    try:
        f = await svc.by_token(token)
        r, url, session = await svc.verify(f, body.ticket, body.code, *request_meta(request))
    except svc.FormError as e:
        raise _err(e)
    response.set_cookie(
        f"lh_sign_{r.id.hex[:16]}", session, max_age=signing_service.SESSION_HOURS * 3600, httponly=True,
        secure=settings.cookie_secure, samesite=settings.cookie_samesite, path="/api/sign",  # type: ignore[arg-type]
    )
    return {"path": "/sign/" + url.rsplit("/sign/", 1)[1]}
