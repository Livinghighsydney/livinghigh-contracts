import uuid
from tortoise import fields
from tortoise.models import Model


class TemplateAsset(Model):
    """Image used inside an editor template (logo, photo). Served at /api/assets/{id} (public, unguessable id)."""

    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    template_id = fields.UUIDField(null=True)
    storage_key = fields.CharField(max_length=500)
    content_type = fields.CharField(max_length=50)
    size = fields.IntField()
    sha256 = fields.CharField(max_length=64)
    created_by = fields.CharField(max_length=120, null=True)
    created_at = fields.DatetimeField(auto_now_add=True)

    class Meta:
        table = "template_assets"


class TemplateAttachment(Model):
    """File sent together with documents made from a template (PandaDoc "Attachments"): price list, house rules …
    Private storage; staff download through a short-lived signed link, signers get it with their document."""

    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    template_id = fields.UUIDField(index=True)
    name = fields.CharField(max_length=255)
    storage_key = fields.CharField(max_length=500)
    content_type = fields.CharField(max_length=100)
    size = fields.IntField()
    sha256 = fields.CharField(max_length=64)
    position = fields.IntField(default=0)
    created_by = fields.CharField(max_length=120, null=True)
    created_at = fields.DatetimeField(auto_now_add=True)

    class Meta:
        table = "template_attachments"
