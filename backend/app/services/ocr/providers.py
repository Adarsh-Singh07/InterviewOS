"""OCR provider ladder (F32).

Provider interface with Tesseract as the default (and currently only)
provider. A screenshot-OCR path (``ocr_image_bytes``) is what the
vision service (F13) calls. New providers plug in by implementing the
``OCRProvider`` protocol and registering in ``PROVIDERS`` — no new
native dependencies are added here.
"""
from __future__ import annotations

from typing import Protocol


class OCRProvider(Protocol):
    name: str

    def ocr_image(self, image_bytes: bytes, language: str = "eng") -> str:
        ...


class TesseractOCRProvider:
    """Tesseract via the existing pytesseract service."""
    name = "tesseract"

    def ocr_image(self, image_bytes: bytes, language: str = "eng") -> str:
        from app.services.ocr.tesseract import extract_text_from_image
        return extract_text_from_image(image_bytes)


PROVIDERS: dict[str, OCRProvider] = {
    "tesseract": TesseractOCRProvider(),
}
DEFAULT_PROVIDER = "tesseract"


def list_providers() -> list[dict]:
    return [{"name": name, "available": True} for name in PROVIDERS]


def ocr_image_bytes(image_bytes: bytes, provider: str = DEFAULT_PROVIDER,
                    language: str = "eng") -> str:
    """OCR an image with the named provider, falling back to Tesseract."""
    impl = PROVIDERS.get(provider) or PROVIDERS[DEFAULT_PROVIDER]
    try:
        return impl.ocr_image(image_bytes, language=language)
    except Exception:
        if provider != DEFAULT_PROVIDER:
            return PROVIDERS[DEFAULT_PROVIDER].ocr_image(image_bytes, language=language)
        raise
