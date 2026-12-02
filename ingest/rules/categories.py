"""Gender and role rules (project plan > Cleaning rules > Gender, Role).

Gender: M/Male/Boy -> Male, F/Female/Girl -> Female, blank -> Unknown, anything else
given -> Other (flagged so typos get caught). Never guessed from the name.

Role: Athlete/ATH/A/SO Athlete -> Athlete; Unified Partner/Partner/UP/P/Peer -> Unified
Partner; "Unified" alone -> Unified Partner + role_ambiguous; blank -> Unknown.
Never inferred from other fields.

A format config can add its own codes (e.g. "P" -> Unified Partner) via value_maps;
those are checked first.
"""

from __future__ import annotations

import re
from typing import Any

from .text import cell_text

MALE, FEMALE, OTHER, UNKNOWN = "Male", "Female", "Other", "Unknown"
ATHLETE, PARTNER = "Athlete", "Unified Partner"

GENDER_MAP = {
    "m": MALE, "male": MALE, "boy": MALE, "man": MALE,
    "f": FEMALE, "female": FEMALE, "girl": FEMALE, "woman": FEMALE,
}
# Values that mean "not given" rather than a real answer.
GENDER_UNKNOWN = {
    "", "u", "unk", "unknown", "na", "n a", "none", "not given", "not specified", "unspecified",
    "prefer not to say", "prefer not to answer", "declined", "blank",
}

ROLE_MAP = {
    "athlete": ATHLETE, "athletes": ATHLETE, "ath": ATHLETE, "a": ATHLETE,
    "so athlete": ATHLETE, "special olympics athlete": ATHLETE, "unified athlete": ATHLETE,
    "unified partner": PARTNER, "unified partners": PARTNER, "partner": PARTNER,
    "partners": PARTNER, "up": PARTNER, "u p": PARTNER, "p": PARTNER, "peer": PARTNER,
    "peer partner": PARTNER, "unified sports partner": PARTNER,
}
ROLE_AMBIGUOUS = {"unified", "unified sports"}
ROLE_UNKNOWN = {"", "unknown", "na", "n a", "none", "tbd"}


def norm_token(value: Any) -> str:
    """Lowercase, punctuation -> space, collapsed. 'U.P.' -> 'u p', ' Athlete ' -> 'athlete'."""
    text = cell_text(value).casefold()
    text = re.sub(r"[^\w\s]|_", " ", text)
    return " ".join(text.split())


def clean_gender(value: Any, value_map: dict[str, str] | None = None) -> tuple[str, list[str]]:
    token = norm_token(value)
    if value_map and token in value_map:
        return value_map[token], []
    if token in GENDER_UNKNOWN:
        return UNKNOWN, []
    if token in GENDER_MAP:
        return GENDER_MAP[token], []
    return OTHER, ["gender_other"]


def clean_role(
    value: Any, value_map: dict[str, str] | None = None, default: str = ""
) -> tuple[str, list[str]]:
    token = norm_token(value)
    if not token and default:
        role, flags = clean_role(default, value_map)
        return role, flags + ["role_from_file"]
    if value_map and token in value_map:
        return value_map[token], []
    if token in ROLE_MAP:
        return ROLE_MAP[token], []
    if token in ROLE_AMBIGUOUS:
        return PARTNER, ["role_ambiguous"]
    if token in ROLE_UNKNOWN:
        return UNKNOWN, []
    return UNKNOWN, ["role_unrecognized"]
