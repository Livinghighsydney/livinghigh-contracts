import uuid
from tortoise import fields
from tortoise.models import Model


class ContentItem(Model):
    """Content library block: reusable document content that can be inserted into any template."""
    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    name = fields.CharField(max_length=255)
    folder_id = fields.UUIDField(null=True)
    content = fields.JSONField(default=dict)  # editor document (TipTap JSON)
    source_id = fields.CharField(max_length=64, null=True)  # PandaDoc id (migration)
    archived_at = fields.DatetimeField(null=True)
    created_by = fields.CharField(max_length=255, default="")
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "content_items"
        ordering = ["name"]
