"""Append-only, hash-chained audit trail (events table).

Every event stores the SHA-256 of (previous event's hash + this event's content). Changing or
deleting any event breaks the chain — `verify_chain` finds it, and the last hash is printed on the
Audit Log PDF. One lock per contract keeps the chain in order (the API runs as one process).
"""
import asyncio
import hashlib
import json
from datetime import timezone

from app.models.event import Event

_locks: dict[str, asyncio.Lock] = {}


def _material(e: Event) -> str:
    created = e.created_at.astimezone(timezone.utc).isoformat(timespec="microseconds")
    return "|".join([
        e.prev_hash or "",
        str(e.contract_id),
        e.type,
        json.dumps(e.payload or {}, sort_keys=True, separators=(",", ":"), default=str),
        str(e.recipient_id or ""),
        e.actor or "",
        e.ip or "",
        e.device or "",
        created,
    ])


def event_hash(e: Event) -> str:
    return hashlib.sha256(_material(e).encode()).hexdigest()


async def log(
    contract_id,
    event_type: str,
    payload: dict | None = None,
    *,
    recipient_id=None,
    actor: str | None = None,
    ip: str | None = None,
    device: str | None = None,
) -> Event:
    key = str(contract_id)
    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:
        last = await Event.filter(contract_id=contract_id).exclude(hash=None).order_by("-created_at").first()
        e = await Event.create(
            contract_id=contract_id, type=event_type, payload=payload or {},
            recipient_id=recipient_id, actor=actor, ip=ip, device=device,
            prev_hash=last.hash if last else None,
        )
        e.hash = event_hash(e)
        await Event.filter(id=e.id).update(hash=e.hash)
    return e


def verify_chain(events: list[Event]) -> tuple[bool, str | None]:
    """(ok, last hash). Events without a hash (logged before the chain existed) are skipped."""
    prev = None
    for e in sorted(events, key=lambda x: x.created_at):
        if not e.hash:
            continue
        if e.prev_hash != prev or event_hash(e) != e.hash:
            return False, None
        prev = e.hash
    return True, prev
