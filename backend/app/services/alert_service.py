"""Email an alert when something breaks on the server (errors in the log), so nobody has to watch the logs.

Goes to ALERT_EMAILS, or else to the people who may switch modules. The same error is emailed once an hour at most, and
never more than 20 alerts a day. Only the error type and the place in the code are sent — never values, message texts
of errors or web addresses, because those can contain personal data or signing links.
It can't tell you that the whole server is down; that needs an outside check of /health.
"""
import asyncio
import logging
import time
import traceback

from app.config import settings

_last: dict[str, float] = {}
_sent: list[float] = []
_SAME, _DAY, _MAX_A_DAY = 3600, 86400, 20


def describe(record: logging.LogRecord) -> tuple[str, str]:
    """(key that identifies the error, safe text). record.msg is the fixed text in our code, without the values."""
    lines = [str(record.msg)[:200] if record.name.startswith("app.") and record.args else record.name]
    key = f"{record.name}:{record.lineno}"
    if record.exc_info and record.exc_info[1]:
        exc = record.exc_info[1]
        lines.append(f"Error type: {type(exc).__name__}")
        frames = [f for f in traceback.extract_tb(exc.__traceback__) if "site-packages" not in f.filename][-6:]
        lines += [f"{f.filename.replace(chr(92), '/').split('/app/')[-1]}:{f.lineno} in {f.name}" for f in frames]
        key = f"{type(exc).__name__}:{frames[-1].filename}:{frames[-1].lineno}" if frames else f"{key}:{type(exc).__name__}"
    else:
        lines.append(f"{record.module}.py:{record.lineno}")
    return key, "\n".join(lines)


def allowed(key: str, now: float | None = None) -> bool:
    now = time.time() if now is None else now
    _sent[:] = [t for t in _sent if now - t < _DAY]
    if now - _last.get(key, float("-inf")) < _SAME or len(_sent) >= _MAX_A_DAY:
        return False
    _last[key] = now
    _sent.append(now)
    return True


class AlertHandler(logging.Handler):
    def __init__(self, loop: asyncio.AbstractEventLoop):
        super().__init__(level=logging.ERROR)
        self.loop = loop
        self.tasks: set[asyncio.Task] = set()

    def emit(self, record: logging.LogRecord) -> None:
        try:
            key, text = describe(record)
            if allowed(key):
                self.loop.call_soon_threadsafe(self._start, text)
        except Exception:
            pass  # an alert must never cause a new problem

    def _start(self, text: str) -> None:
        t = self.loop.create_task(_send(text))
        self.tasks.add(t)
        t.add_done_callback(self.tasks.discard)


async def _send(text: str) -> None:
    from app.models.user import User
    from app.services import email_service
    try:
        to = [e.strip() for e in settings.alert_emails.split(",") if "@" in e] or [
            u.email for u in await User.filter(can_switch_modules=True, is_active=True)]
        for email in to:
            await email_service.send_staff_notice(
                to_email=email, to_name="", subject="Problem on the Living High contracts server",
                text="The contracts server reported an error. The same error is emailed once an hour at most.\n\n" + text,
                link=settings.frontend_url, button="Open the app")
    except Exception as exc:
        logging.getLogger(__name__).warning("Alert email failed: %s", type(exc).__name__)


_LOGGERS = ("", "uvicorn")  # uvicorn's loggers don't pass their records on to the root logger


def install() -> AlertHandler:
    h = AlertHandler(asyncio.get_running_loop())
    for name in _LOGGERS:
        logging.getLogger(name).addHandler(h)
    return h


def remove(h: AlertHandler) -> None:
    for name in _LOGGERS:
        logging.getLogger(name).removeHandler(h)
