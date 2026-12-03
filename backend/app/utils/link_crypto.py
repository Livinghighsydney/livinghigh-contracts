"""Encrypt signing-link tokens at rest so staff can "Copy link" later.

The database keeps the SHA-256 of the token (for lookups) plus this encrypted copy (Fernet =
AES-128-CBC + HMAC-SHA256). Key: LINK_SECRET, or a key derived from SESSION_SECRET.
"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.config import settings


def _fernet() -> Fernet:
    secret = settings.link_secret or f"link-key:{settings.session_secret}"
    key = base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest())
    return Fernet(key)


def encrypt(token: str) -> str:
    return _fernet().encrypt(token.encode()).decode()


def decrypt(blob: str) -> str | None:
    try:
        return _fernet().decrypt(blob.encode()).decode()
    except (InvalidToken, ValueError):
        return None
