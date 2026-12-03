"""Token encryption for OAuth tokens (F25/F24).

Fernet (cryptography, already in requirements) with a key derived from
SECRET_KEY via SHA-256. Tokens are stored encrypted in the
``calendar_tokens`` table; plaintext is never persisted.
"""
from __future__ import annotations

import base64
import hashlib

from app.core.config import settings


def _fernet():
    from cryptography.fernet import Fernet

    key = base64.urlsafe_b64encode(hashlib.sha256(settings.SECRET_KEY.encode()).digest())
    return Fernet(key)


def encrypt_token(token_json: str) -> str:
    return _fernet().encrypt(token_json.encode()).decode()


def decrypt_token(encrypted: str) -> str:
    return _fernet().decrypt(encrypted.encode()).decode()
