"""Screen understanding / vision (F13, backend half).

Intake: base64 image (or image URL) + optional question + session id.
The image is OCR'd with the F32 ladder, then image + OCR text +
question go to a vision-capable model — OpenAI chat completions with
an image URL first, Gemini inline image second — reusing the provider
chain. Images are held in memory only; nothing is stored on disk.
"""
from __future__ import annotations

import base64
import binascii
import io
import ipaddress
import socket
from urllib.parse import urlparse

from app.core.config import settings

MAX_IMAGE_BYTES = 8 * 1024 * 1024
LONG_EDGE_PX = 1280


def _assert_public_url(url: str) -> None:
    """Reject image URLs that do not point at a public address.

    The endpoint fetches the URL server-side, so without this check an
    authenticated caller could make the backend request internal
    addresses (cloud metadata endpoints, localhost services). Only
    http/https URLs whose host resolves entirely to public IPs pass.
    Raises ValueError on any problem.
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("image_url must use http or https")
    host = (parsed.hostname or "").strip()
    if not host:
        raise ValueError("image_url has no host")
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError as e:
        raise ValueError(f"image_url host could not be resolved: {e}")
    for _family, _type, _proto, _canon, sockaddr in infos:
        try:
            ip = ipaddress.ip_address(sockaddr[0])
        except ValueError:
            raise ValueError("image_url resolved to an invalid address")
        if (ip.is_private or ip.is_loopback or ip.is_link_local
                or ip.is_multicast or ip.is_reserved or ip.is_unspecified):
            raise ValueError("image_url must point at a public address")


def decode_image(image_base64: str | None, image_url: str | None) -> bytes:
    """Decode a base64 image (data-URI prefix tolerated) or fetch a URL.

    Returns raw image bytes. Raises ValueError on bad input.
    """
    import httpx

    if image_base64:
        data = image_base64.strip()
        if "," in data and data.startswith("data:"):
            data = data.split(",", 1)[1]
        try:
            raw = base64.b64decode(data, validate=False)
        except (binascii.Error, ValueError) as e:
            raise ValueError(f"image_base64 is not valid base64: {e}")
        if not raw:
            raise ValueError("image_base64 decoded to empty bytes")
        if len(raw) > MAX_IMAGE_BYTES:
            raise ValueError("image exceeds 8 MB limit")
        return raw
    if image_url:
        _assert_public_url(image_url)
        resp = httpx.get(image_url, timeout=30.0, follow_redirects=True)
        resp.raise_for_status()
        if len(resp.content) > MAX_IMAGE_BYTES:
            raise ValueError("image exceeds 8 MB limit")
        return resp.content
    raise ValueError("provide image_base64 or image_url")


def resize_image(image_bytes: bytes) -> bytes:
    """Resize so the long edge is <= 1280 px; returns PNG bytes."""
    from PIL import Image

    image = Image.open(io.BytesIO(image_bytes))
    if image.mode not in ("RGB", "L"):
        image = image.convert("RGB")
    width, height = image.size
    longest = max(width, height)
    if longest > LONG_EDGE_PX:
        scale = LONG_EDGE_PX / longest
        image = image.resize((max(1, int(width * scale)), max(1, int(height * scale))))
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


async def _vision_openai(image_b64: str, ocr_text: str, question: str) -> str:
    import httpx

    headers = {"Content-Type": "application/json",
               "Authorization": f"Bearer {settings.OPENAI_API_KEY}"}
    user_text = (question or "Describe what is on this screen and answer any question visible in it.")
    if ocr_text:
        user_text += f"\n\nOCR text from the image:\n{ocr_text}"
    payload = {
        "model": "gpt-5.4-mini",
        "messages": [{
            "role": "user",
            "content": [
                {"type": "text", "text": user_text},
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{image_b64}"}},
            ],
        }],
        "max_completion_tokens": 1024,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post("https://api.openai.com/v1/chat/completions",
                                 json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json()
    return data["choices"][0]["message"]["content"]


async def _vision_gemini(image_bytes: bytes, ocr_text: str, question: str) -> str:
    from google import genai
    from google.genai import types

    client = None
    if settings.GEMINI_API_KEY_1:
        client = genai.Client(api_key=settings.GEMINI_API_KEY_1)
    elif settings.GEMINI_API_KEY_2:
        client = genai.Client(api_key=settings.GEMINI_API_KEY_2)
    if client is None:
        raise ValueError("Gemini API key not configured")
    user_text = (question or "Describe what is on this screen and answer any question visible in it.")
    if ocr_text:
        user_text += f"\n\nOCR text from the image:\n{ocr_text}"
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type="image/png"),
            user_text,
        ],
    )
    return response.text or ""


async def answer_image(image_bytes: bytes, question: str | None = None) -> dict:
    """OCR + vision answer for raw image bytes.

    Returns {ocr_text, answer, provider}. Raises ValueError when the
    bytes are not a decodable image, or when no vision provider is
    configured.
    """
    from app.services.ocr.providers import ocr_image_bytes

    try:
        resized = resize_image(image_bytes)
    except Exception as e:
        raise ValueError(f"image could not be decoded as an image: {e}")
    try:
        ocr_text = ocr_image_bytes(resized)
    except Exception:
        ocr_text = ""
    image_b64 = base64.b64encode(resized).decode("ascii")
    errors: list[str] = []
    if settings.OPENAI_API_KEY:
        try:
            answer = await _vision_openai(image_b64, ocr_text, question or "")
            return {"ocr_text": ocr_text, "answer": answer, "provider": "openai"}
        except Exception as e:
            errors.append(f"openai: {e}")
    if settings.GEMINI_API_KEY_1 or settings.GEMINI_API_KEY_2:
        try:
            answer = await _vision_gemini(resized, ocr_text, question or "")
            return {"ocr_text": ocr_text, "answer": answer, "provider": "gemini"}
        except Exception as e:
            errors.append(f"gemini: {e}")
    raise ValueError(
        "No vision provider available (set OPENAI_API_KEY or GEMINI_API_KEY_1). "
        + "; ".join(errors)
    )
