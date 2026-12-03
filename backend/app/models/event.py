import uuid
from tortoise import fields
from tortoise.models import Model


class Event(Model):
    """Append-only audit log — never update or delete rows.

    `payload` holds no personal data (ids, hashes, statuses only). For the own signing engine the
    audit trail also needs who/where: `recipient_id`, `ip`, `device` — shown only in the audit log
    and on the contract page. `prev_hash` / `hash` chain the events so a changed or deleted row is detectable.
    """

    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    contract = fields.ForeignKeyField(
        "models.Contract", related_name="events", on_delete=fields.CASCADE
    )
    type = fields.CharField(max_length=100)
    payload = fields.JSONField()
    recipient_id = fields.UUIDField(null=True)
    actor = fields.CharField(max_length=255, null=True)  # staff display name for staff actions
    ip = fields.CharField(max_length=64, null=True)
    device = fields.CharField(max_length=120, null=True)
    prev_hash = fields.CharField(max_length=64, null=True)
    hash = fields.CharField(max_length=64, null=True)
    created_at = fields.DatetimeField(auto_now_add=True)

    class Meta:
        table = "events"
        ordering = ["created_at"]
