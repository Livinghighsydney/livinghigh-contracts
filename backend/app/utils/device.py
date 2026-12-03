"""Short, human device label for the audit log: "iPhone · Safari", "Windows · Chrome 142"."""
import re

from fastapi import Request


def client_ip(request: Request) -> str:
    # Behind Vercel/Railway the real client IP is the first X-Forwarded-For entry.
    fwd = request.headers.get("x-forwarded-for", "")
    ip = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")
    return ip[:64]


def device_label(user_agent: str | None) -> str:
    ua = user_agent or ""
    if not ua:
        return "Unknown device"
    if "iPhone" in ua:
        os_name = "iPhone"
    elif "iPad" in ua:
        os_name = "iPad"
    elif "Android" in ua:
        os_name = "Android"
    elif "Windows" in ua:
        os_name = "Windows"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        os_name = "Mac"
    elif "Linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Other"
    # Order matters: Edge and Opera also say "Chrome"; Chrome also says "Safari".
    for name, pattern in (
        ("Edge", r"Edg(?:e|A|iOS)?/(\d+)"), ("Opera", r"OPR/(\d+)"), ("Samsung Internet", r"SamsungBrowser/(\d+)"),
        ("Firefox", r"(?:Firefox|FxiOS)/(\d+)"), ("Chrome", r"(?:Chrome|CriOS)/(\d+)"), ("Safari", r"Version/(\d+).*Safari"),
    ):
        m = re.search(pattern, ua)
        if m:
            return f"{os_name} · {name} {m.group(1)}"[:120]
    return os_name


def request_meta(request: Request) -> tuple[str, str]:
    return client_ip(request), device_label(request.headers.get("user-agent"))
