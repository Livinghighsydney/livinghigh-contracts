import uuid
from tortoise import fields
from tortoise.models import Model

# Each left-menu section has its own folder tree (like PandaDoc).
SECTIONS = ("templates", "content_library", "forms")


class Folder(Model):
    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    section = fields.CharField(max_length=30, default="templates")
    name = fields.CharField(max_length=255)
    # No parent = top level ("All templates"). Any depth is allowed.
    parent_id = fields.UUIDField(null=True)
    # PandaDoc folder uuid, set by the migration importer (Phase 14.10) so a re-run doesn't duplicate.
    source_id = fields.CharField(max_length=64, null=True)
    created_by = fields.CharField(max_length=255, default="")
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "folders"
        ordering = ["name"]
