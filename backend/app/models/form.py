import uuid
from tortoise import fields
from tortoise.models import Model


class Form(Model):
    """A public link: anyone who opens it gives their name and email, confirms a code, then fills in and signs their
    own contract made from an editor template (ROADMAP Phase 14 — PandaDoc "Forms")."""
    id = fields.UUIDField(pk=True, default=uuid.uuid4)
    name = fields.CharField(max_length=200)
    intro = fields.TextField(default="")  # shown on the first page
    template_id = fields.UUIDField()
    role_id = fields.CharField(max_length=40)  # the template role the person on the link plays
    people = fields.JSONField(default=list)  # everyone else: [{role_id, name, email}]
    variables = fields.JSONField(default=dict)  # values for the template's own variables
    folder_id = fields.UUIDField(null=True)
    token = fields.CharField(max_length=64, unique=True)  # part of the public address — not a secret
    is_open = fields.BooleanField(default=True)
    submissions = fields.IntField(default=0)  # contracts started through the link
    last_submitted_at = fields.DatetimeField(null=True)
    owner = fields.ForeignKeyField("models.User", related_name="forms", null=True, on_delete=fields.SET_NULL)
    created_by = fields.CharField(max_length=255)
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "forms"
        ordering = ["name"]
