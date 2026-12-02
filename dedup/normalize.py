"""Small text helpers used for matching only (never shown to users)."""

from __future__ import annotations

import re
import unicodedata

_NON_LETTER = re.compile(r"[^a-z ]+")
_SPACES = re.compile(r"\s+")


def norm_text(value: str | None) -> str:
    """Lowercase, accents removed, punctuation dropped, spaces collapsed."""
    if not value:
        return ""
    value = unicodedata.normalize("NFKD", value)
    value = "".join(c for c in value if not unicodedata.combining(c)).lower()
    value = re.sub(r"[^a-z0-9 ]+", " ", value)
    return _SPACES.sub(" ", value).strip()


def norm_name(value: str | None) -> str:
    """Like norm_text, but hyphens/apostrophes are removed without a space
    ("O'Brien" -> "obrien") and digits are dropped."""
    if not value:
        return ""
    value = unicodedata.normalize("NFKD", value)
    value = "".join(c for c in value if not unicodedata.combining(c)).lower()
    value = value.replace("'", "").replace("’", "")
    value = value.replace("-", " ")
    value = _NON_LETTER.sub(" ", value)
    return _SPACES.sub(" ", value).strip()


def norm_id(value: str | None) -> str:
    """Student IDs: strip spaces and leading zeros so "00104233" == "104233"."""
    if not value:
        return ""
    value = re.sub(r"\s+", "", value).lower()
    stripped = value.lstrip("0")
    return stripped or value
