"""Small helpers for turning spreadsheet cell values into text."""

from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Any

_WS = re.compile(r"\s+")


def cell_text(value: Any) -> str:
    """Text for a cell value as it would read on the roster.

    Strings are returned unchanged (so raw columns stay exact). Excel numbers that are
    whole (104233.0) lose the '.0'. Date cells become YYYY-MM-DD.
    """
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, datetime):
        if value.time() == time(0, 0):
            return value.date().isoformat()
        return value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def squash(text: str) -> str:
    """Trim and collapse runs of whitespace (incl. non-breaking spaces) to one space."""
    return _WS.sub(" ", text.replace(" ", " ")).strip()


def is_blank(value: Any) -> bool:
    return squash(cell_text(value)) == ""


def header_key(text: Any) -> str:
    """Normalize header/label text: case, periods and punctuation don't matter.
    'D.O.B.' == 'DOB', 'Student ID #' == 'student id', 'Athlete/Partner' == 'athlete partner'."""
    s = cell_text(text).casefold().replace(".", "")
    s = re.sub(r"[^\w\s]|_", " ", s)
    return " ".join(s.split())
