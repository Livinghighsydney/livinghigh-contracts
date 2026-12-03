import uuid
from tortoise import fields
from tortoise.models import Model


class Template(Model):
    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    name = fields.CharField(max_length=255)
    template_key = fields.CharField(max_length=100, unique=True)
    description = fields.TextField(default="")
    documenso_template_id = fields.CharField(max_length=255, null=True)
    pdf_storage_key = fields.CharField(max_length=500, null=True)
    fields_json = fields.JSONField(default=list)
    recipient_map = fields.JSONField(default=dict)
    # "documenso" (old) or "own". Templates are switched one at a time (ROADMAP Phase 13).
    engine = fields.CharField(max_length=20, default="documenso")
    # "pdf" = uploaded PDF with boxes on top · "document" = built in our editor (Phase 14).
    kind = fields.CharField(max_length=20, default="pdf")
    content = fields.JSONField(default=dict)        # editor document (TipTap JSON), kind="document"
    page_settings = fields.JSONField(default=dict)  # size, orientation, margins (kind="document")
    folder_id = fields.UUIDField(null=True)          # folders.id; none = top level
    source_id = fields.CharField(max_length=64, null=True)  # PandaDoc template id (migration)
    # Archived = hidden from lists and New Contract, can be restored. Contracts already made keep working.
    archived_at = fields.DatetimeField(null=True)
    document_saved_at = fields.DatetimeField(null=True)  # last editor save (conflict check; renames don't count)
    is_active = fields.BooleanField(default=True)
    created_by = fields.CharField(max_length=255)
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "templates"
        ordering = ["-created_at"]
