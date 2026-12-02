"""Name cleaning rules (project plan > Cleaning rules > Names).

1. Trim, collapse spaces, strip stray characters (*, trailing commas, list numbers).
2. One name column: "Last, First" splits on the comma; "First Last" on the space.
   3+ words with no comma: the first word is the first name and the rest is the last
   name, flagged name_split_guess. (The plan said "split on the last space", but in real
   rosters most 3-word names are two surnames: "Mateo Pires Barbosa".)
3. Title-case for display, keeping hyphens and apostrophes ("o'brien" -> "O'Brien").
4. name_key for matching: lowercase, accents and punctuation removed.
5. Nicknames are left alone; dedup handles them.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from .text import squash

SUFFIXES = {"jr", "sr", "junior", "ii", "iii", "iv", "v"}
ROMAN = {"ii", "iii", "iv"}
# Words that start a last name ("Dos Santos", "De Pina", "Saint Germain", "Van Buren").
# "First Particle ..." is then unambiguous ("Jose De La Cruz"), so it isn't flagged as a guess.
PARTICLES = {
    "de", "da", "das", "do", "dos", "del", "della", "der", "di", "du", "la", "le", "van", "von",
    "st", "saint", "san", "santa", "mac", "mc", "o", "jn",
}

_APOSTROPHES = str.maketrans({"’": "'", "‘": "'", "`": "'", "´": "'"})
_LIST_NUMBER = re.compile(r"^\s*(?:#\s*)?\d+\s*[.):\-]\s*|^\s*#\s*\d+\s+")
_KEEP = set(" '-,.")
_EDGE = " ,;:'-"
# A trailing period is part of the name after a suffix or an initial ("Jr.", "Jordan M.").
_ABBREVIATION_END = re.compile(r"(?:^|[\s,])(?:jr|sr|st|[^\W\d_])\.$", re.IGNORECASE)
_SEPARATOR = re.compile(r"[\s\-]+")
# 'Gerald (Gus) Whitman', 'Robert "Bobby" Smith': a nickname written inside the name.
_NICKNAME = re.compile(r'\s*(?:\([^()]*\)|\[[^\[\]]*\]|"[^"]*"|“[^”]*”)\s*')


def strip_nickname(raw: str) -> tuple[str, bool]:
    """Remove a parenthesized/quoted nickname. Returns (text, whether one was removed)."""
    out = _NICKNAME.sub(" ", raw)
    return out, out != raw


@dataclass
class NameResult:
    first: str
    last: str
    flags: list[str] = field(default_factory=list)


def preclean(raw: str) -> tuple[str, bool]:
    """Strip stray characters. Returns (cleaned text, whether characters were removed).

    Commas are kept (they're needed to spot "Last, First"); only leading/trailing and
    repeated ones are removed.
    """
    text = squash(unicodedata.normalize("NFC", raw).translate(_APOSTROPHES))
    before = text
    text = _LIST_NUMBER.sub("", text)
    text = "".join(ch for ch in text if ch.isalpha() or ch in _KEEP)
    text = re.sub(r"\s*,[\s,]*", ", ", text)  # "Rivera ,, Jordan" -> "Rivera, Jordan"
    text = re.sub(r"\s*-\s*", "-", text)  # "Smith - Jones" -> "Smith-Jones"
    text = squash(text).strip(_EDGE).lstrip(".")
    while text.endswith(".") and not _ABBREVIATION_END.search(text):
        text = text[:-1].rstrip(_EDGE)
    text = squash(text)
    changed = _compact(text) != _compact(before)
    return text, changed


def _compact(text: str) -> str:
    return re.sub(r"[\s,]", "", text)


def smart_case(name: str) -> str:
    """Title-case a name that is ALL CAPS or all lowercase. Mixed case is kept as written
    (so 'McDonald', 'DeShawn' and 'LeBron' survive)."""
    if not name or (name != name.upper() and name != name.lower()):
        return name
    parts = re.split(r"([\s\-]+)", name)  # keeps the separators, so hyphens survive
    return "".join(p if _SEPARATOR.fullmatch(p) else _cap_token(p) for p in parts if p)


def _cap_token(token: str) -> str:
    low = token.lower()
    bare = low.strip(".")
    if bare in ROMAN:
        return low.upper()
    if len(low) > 2 and low[1] == "'" and low[0].isalpha():  # o'brien, d'angelo
        return low[0].upper() + "'" + low[2:3].upper() + low[3:]
    if low.startswith("mc") and len(low) > 2 and low[2].isalpha():  # mccarthy -> McCarthy
        return "Mc" + low[2].upper() + low[3:]
    return low[:1].upper() + low[1:]


def split_full_name(cleaned: str, order: str = "first_last") -> NameResult:
    """Split one pre-cleaned name column into first and last."""
    if not cleaned:
        return NameResult("", "")

    if "," in cleaned:
        last, first = cleaned.split(",", 1)
        first = squash(first.replace(",", " "))
        return NameResult(first.strip(_EDGE), last.strip(_EDGE), ["name_reordered"])

    words = cleaned.split(" ")
    if len(words) == 1:
        return NameResult(words[0], "")

    if order == "last_first":
        flags = ["name_reordered"] + (["name_split_guess"] if len(words) >= 3 else [])
        return NameResult(" ".join(words[1:]), words[0], flags)

    suffix = ""
    if len(words) >= 3 and words[-1].lower().strip(".") in SUFFIXES:
        suffix = words.pop()

    flags: list[str] = []
    first, last = words[0], " ".join(words[1:])
    if len(words) >= 3 and words[1].lower().strip(".") not in PARTICLES:
        flags.append("name_split_guess")
    if suffix:
        last = f"{last} {suffix}"
    return NameResult(first, last, flags)


def clean_full_name(raw: str, order: str = "first_last") -> NameResult:
    """Rules 1-3 for a roster with a single name column."""
    text, had_nickname = strip_nickname(raw)
    cleaned, changed = preclean(text)
    result = split_full_name(cleaned, order)
    if changed:
        result.flags.insert(0, "name_chars_removed")
    if had_nickname:
        result.flags.insert(0, "name_nickname_in_parens")
    result.first = smart_case(result.first)
    result.last = smart_case(result.last)
    return result


def clean_name_parts(first_raw: str, last_raw: str) -> NameResult:
    """Rules 1 and 3 for a roster with separate first and last name columns."""
    first_raw, nick_first = strip_nickname(first_raw)
    last_raw, nick_last = strip_nickname(last_raw)
    first, changed_first = preclean(first_raw)
    last, changed_last = preclean(last_raw)
    flags = ["name_nickname_in_parens"] if (nick_first or nick_last) else []
    flags += ["name_chars_removed"] if (changed_first or changed_last) else []
    return NameResult(smart_case(first.replace(",", "")), smart_case(last.replace(",", "")), flags)


def _key_part(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.casefold().replace("-", " ")
    text = "".join(ch for ch in text if ch.isalnum() or ch == " ")
    return " ".join(text.split())


def name_key(first: str, last: str) -> str:
    """Matching key: 'first last', lowercase, no accents or punctuation. Never shown to users."""
    return " ".join(p for p in (_key_part(first), _key_part(last)) if p)
