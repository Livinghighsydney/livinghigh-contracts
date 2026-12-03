import uuid
from enum import Enum
from tortoise import fields
from tortoise.models import Model


class ContractStatus(str, Enum):
    DRAFT = "draft"
    QUEUED = "queued"  # Documenso rate limit — the send queue sends it automatically
    SENT = "sent"
    VIEWED = "viewed"
    COMPLETED = "completed"
    REJECTED = "rejected"
    CANCELLED = "cancelled"
    ARCHIVED = "archived"


class Contract(Model):
    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    template_key = fields.CharField(max_length=100)
    template_version = fields.CharField(max_length=50, default="1")
    status = fields.CharEnumField(ContractStatus, default=ContractStatus.DRAFT)
    documenso_envelope_id = fields.CharField(max_length=255, null=True)
    # "documenso" = old contracts (finish in Documenso); "own" = our signing engine (ROADMAP Phase 13).
    engine = fields.CharField(max_length=20, default="documenso")
    # Human document ID shown on the certificate/verify page: LH-20261130-6F2A9C (utils/reference.py).
    reference = fields.CharField(max_length=32, unique=True, null=True)
    completed_at = fields.DatetimeField(null=True)

    tenant_name = fields.CharField(max_length=255)
    tenant_email = fields.CharField(max_length=255)
    property_address = fields.CharField(max_length=500, default="")
    room_number = fields.CharField(max_length=50, null=True)
    weekly_rent = fields.DecimalField(max_digits=10, decimal_places=2, null=True)
    bond_amount = fields.DecimalField(max_digits=10, decimal_places=2, null=True)
    start_date = fields.DateField(null=True)
    end_date = fields.DateField(null=True)
    # Staff answers to the template's "staff choose" fields: {template field id: value}
    custom_values = fields.JSONField(default=dict)
    # Send queue: email text to use and when to try again.
    send_subject = fields.CharField(max_length=255, null=True)
    send_message = fields.TextField(null=True)
    next_send_at = fields.DatetimeField(null=True)

    # ---- editor templates (ROADMAP 14.8) ----
    # Frozen copy of the template at creation: {"content": TipTap JSON, "page_settings": {...}}. Staff can still
    # edit it while the contract is a draft; after sending it never changes (it's what everyone signs).
    doc = fields.JSONField(null=True)
    template_id = fields.UUIDField(null=True)
    title = fields.CharField(max_length=255, null=True)  # document name shown to recipients
    variables = fields.JSONField(default=dict)  # custom variable values: {"Tenant.Outstanding": "$120"}
    approval_status = fields.CharField(max_length=20, null=True)  # pending | approved | rejected
    approval_by = fields.CharField(max_length=255, null=True)
    approval_at = fields.DatetimeField(null=True)
    approval_note = fields.TextField(null=True)
    send_on_approval = fields.BooleanField(default=False)  # staff pressed Send: it goes out when someone approves
    suggestions = fields.JSONField(default=list)  # recipients' suggested edits [{id, by, text, quote, at, resolved_by, resolved_at}]
    attachments = fields.JSONField(default=list)  # template attachments copied at creation [{id, name, storage_key, ...}]
    sent_at = fields.DatetimeField(null=True)

    created_by = fields.CharField(max_length=255)  # display name at creation time
    # Who owns the contract. Members only see their own; Admins/Managers see all.
    owner = fields.ForeignKeyField("models.User", related_name="contracts", null=True, on_delete=fields.SET_NULL)
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "contracts"
        ordering = ["-created_at"]
