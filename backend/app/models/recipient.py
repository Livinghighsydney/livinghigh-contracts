import uuid
from tortoise import fields
from tortoise.models import Model


class Recipient(Model):
    """Someone on a contract.

    Roles (own engine): "operator" (Living High manager — fills the agreement details, signs first),
    "tenant" (occupant — own boxes only: questions, signature, ID), "viewer" (CC — view only).
    Old Documenso contracts only have one "tenant" with `signing_url` set.
    """

    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    contract = fields.ForeignKeyField(
        "models.Contract", related_name="recipients", on_delete=fields.CASCADE
    )
    name = fields.CharField(max_length=255)
    email = fields.CharField(max_length=255)
    role = fields.CharField(max_length=50)  # operator | tenant | viewer   (old: tenant)
    signed_at = fields.DatetimeField(null=True)
    documenso_recipient_id = fields.IntField(null=True)
    signing_url = fields.CharField(max_length=1000, null=True)  # Documenso contracts: personal link we email

    # ---- own engine ----
    slot = fields.IntField(default=1)  # tenant 1, 2, 3 … (order on the agreement)
    # waiting (not their turn) | sent | opened | signed | declined | viewer
    status = fields.CharField(max_length=20, default="waiting")
    token_hash = fields.CharField(max_length=64, unique=True, null=True)  # SHA-256 of the link token
    token_enc = fields.TextField(null=True)  # the token, encrypted — lets staff "Copy link"
    link_expires_at = fields.DatetimeField(null=True)
    require_code = fields.BooleanField(default=True)  # 6-digit email code before signing
    otp_hash = fields.CharField(max_length=64, null=True)
    otp_expires_at = fields.DatetimeField(null=True)
    otp_attempts = fields.IntField(default=0)
    otp_sent_at = fields.DatetimeField(null=True)
    otp_verified_at = fields.DatetimeField(null=True)
    identity_method = fields.CharField(max_length=20, null=True)  # email_code | staff_login
    session_hash = fields.CharField(max_length=64, null=True)  # browser that passed the email code
    session_expires_at = fields.DatetimeField(null=True)
    consent_at = fields.DatetimeField(null=True)
    opened_at = fields.DatetimeField(null=True)
    declined_at = fields.DatetimeField(null=True)
    decline_reason = fields.TextField(null=True)
    values = fields.JSONField(default=dict)  # this person's answers: {template field id: value}
    signature_kind = fields.CharField(max_length=10, null=True)  # drawn | typed
    sign_ip = fields.CharField(max_length=64, null=True)
    sign_device = fields.CharField(max_length=120, null=True)
    # ---- editor templates: which template role this person plays (role = operator/tenant/viewer by role kind)
    role_id = fields.CharField(max_length=40, null=True)
    role_name = fields.CharField(max_length=60, null=True)
    sign_order = fields.IntField(default=1)
    last_emailed_at = fields.DatetimeField(null=True)  # reminders
    created_at = fields.DatetimeField(auto_now_add=True, null=True)

    class Meta:
        table = "recipients"


class Upload(Model):
    """A file a signer gave us: ID / attachment, live photo, or their signature / initials image."""

    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    contract = fields.ForeignKeyField("models.Contract", related_name="uploads", on_delete=fields.CASCADE)
    recipient = fields.ForeignKeyField("models.Recipient", related_name="uploads", on_delete=fields.CASCADE)
    field_id = fields.CharField(max_length=64)
    kind = fields.CharField(max_length=20)  # attachment | photo | signature | initials
    storage_key = fields.CharField(max_length=500)
    filename = fields.CharField(max_length=255)
    content_type = fields.CharField(max_length=100)
    size = fields.IntField()
    sha256 = fields.CharField(max_length=64)
    capture = fields.CharField(max_length=20, null=True)  # photos: camera | file
    replaced = fields.BooleanField(default=False)  # superseded by a newer upload for the same field
    created_at = fields.DatetimeField(auto_now_add=True)

    class Meta:
        table = "uploads"
