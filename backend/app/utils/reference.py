"""Human-readable, unique document ID: LH-<YYYYMMDD>-<first 6 hex of the contract uuid>.

Example: LH-20261130-6F2A9C. Date = when the contract was created (Sydney time), so IDs sort by date.
The uuid part makes it unique; the database column must still be UNIQUE as a safety net.
"""
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

SYDNEY = ZoneInfo("Australia/Sydney")


def make_reference(contract_id: UUID | str, created_at: datetime) -> str:
    hex6 = str(contract_id).replace("-", "")[:6].upper()
    return f"LH-{created_at.astimezone(SYDNEY):%Y%m%d}-{hex6}"
