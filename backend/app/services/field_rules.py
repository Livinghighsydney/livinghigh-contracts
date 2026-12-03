"""Which person fills which box, "show only if", and checking a signer's answers.

Pure functions (no database) — used by the signing API and by the PDF finaliser.
Owners: "operator" (Living High manager: staff/data fields + their own boxes) or "tenant".
Values: staff fields live in contract.custom_values; everything else in recipient.values.
"""
import re
from datetime import date

AUTO_TYPES = {"DATE"}  # "Date signed" — filled automatically when the person finishes
UPLOAD_TYPES = {"ATTACHMENT", "PHOTO", "SIGNATURE", "INITIALS"}  # value = upload id(s)
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def owner(f: dict) -> str:
    if f.get("staffFill") or f.get("dataKey"):
        return "operator"
    return "operator" if f.get("recipient") == "operator" else "tenant"


def fields_for(template_fields: list[dict], role: str) -> list[dict]:
    """Boxes this role fills in (viewers fill nothing)."""
    if role not in ("operator", "tenant"):
        return []
    return [f for f in template_fields if owner(f) == role and not f.get("dataKey")]


def label(f: dict) -> str:
    names = {
        "SIGNATURE": "Signature", "INITIALS": "Initials", "DATE": "Date signed", "NAME": "Full name",
        "EMAIL": "Email", "TEXT": "Text", "NUMBER": "Number", "CHECKBOX": "Checkbox", "RADIO": "Choice",
        "DROPDOWN": "Dropdown", "ATTACHMENT": "Attachment", "PHOTO": "Live photo",
    }
    if f.get("tickOnly") and f.get("staffFill"):
        return f.get("group") or "Tick box"
    return (f.get("label") or "").strip() or names.get(f["type"], f["type"].title())


def is_visible(f: dict, values: dict) -> bool:
    cond = f.get("showIf")
    if not cond:
        return True
    answer = values.get(cond.get("field"))
    if isinstance(answer, list):
        return cond.get("equals") in answer
    return answer == cond.get("equals")


def has_value(f: dict, v) -> bool:
    if v is None:
        return False
    if f["type"] == "CHECKBOX" and f.get("tickOnly"):
        return v is True
    if isinstance(v, (list, dict)):
        return len(v) > 0
    return str(v).strip() != ""


def clean_value(f: dict, v):
    """Check one answer for one box; returns the cleaned value or raises ValueError (staff-safe text)."""
    name = label(f)
    t = f["type"]
    if t in AUTO_TYPES:
        raise ValueError(f"“{name}” is filled in automatically.")
    if v is None or v == "" or v == []:
        return None
    if t == "CHECKBOX" and f.get("tickOnly"):
        if not isinstance(v, bool):
            raise ValueError(f"“{name}” must be ticked or not.")
        return v
    if t == "CHECKBOX":
        if not isinstance(v, list) or any(not isinstance(x, str) for x in v):
            raise ValueError(f"“{name}”: choose from the list.")
        options = f.get("options") or []
        if any(x not in options for x in v):
            raise ValueError(f"“{name}” has an option that isn't on the agreement.")
        return [o for o in options if o in v]  # keep the template's order
    if t in UPLOAD_TYPES:
        ids = v if isinstance(v, list) else [v]
        if any(not isinstance(x, str) or not re.fullmatch(r"[0-9a-f-]{36}", x) for x in ids):
            raise ValueError(f"“{name}”: upload the file again.")
        if t == "ATTACHMENT":
            if len(ids) > (f.get("maxFiles") or 1):
                raise ValueError(f"“{name}”: up to {f.get('maxFiles') or 1} file(s).")
            return ids
        return ids[0]
    text = str(v).strip()
    if t in ("RADIO", "DROPDOWN"):
        if text not in (f.get("options") or []):
            raise ValueError(f"“{name}”: choose one of the options.")
        return text
    if t == "EMAIL":
        if len(text) > 255 or not _EMAIL.match(text):
            raise ValueError(f"“{name}” must be an email address.")
        return text
    if t == "NUMBER":
        try:
            n = float(text)
        except ValueError:
            raise ValueError(f"“{name}” must be a number.") from None
        if f.get("minValue") is not None and n < f["minValue"]:
            raise ValueError(f"“{name}” must be at least {f['minValue']:g}.")
        if f.get("maxValue") is not None and n > f["maxValue"]:
            raise ValueError(f"“{name}” must be at most {f['maxValue']:g}.")
        return f"{n:g}"
    if f.get("dateInput"):
        m = re.fullmatch(r"(\d{2})/(\d{2})/(\d{4})", text)
        try:
            if not m:
                raise ValueError
            date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        except ValueError:
            raise ValueError(f"“{name}” must be a date (dd/mm/yyyy).") from None
        return text
    limit = f.get("characterLimit") or 1000
    if len(text) > limit:
        raise ValueError(f"“{name}” is longer than {limit} characters.")
    return text


def missing(fields: list[dict], values: dict) -> list[str]:
    """Labels of required, visible boxes that are still empty (auto boxes excluded)."""
    out = []
    for f in fields:
        if f["type"] in AUTO_TYPES or f.get("staffFill"):
            continue
        if f.get("required", True) and is_visible(f, values) and not has_value(f, values.get(f["id"])):
            out.append(label(f))
    return out


def drop_hidden(fields: list[dict], values: dict) -> dict:
    """Remove answers to boxes that are hidden by "show only if" (e.g. Govt support when not a citizen)."""
    by_id = {f["id"]: f for f in fields}
    return {k: v for k, v in values.items() if k not in by_id or is_visible(by_id[k], values)}
