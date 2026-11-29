"""School-year handling. Output format is '2025-26' (fall year, two-digit spring year).

Where the school year comes from, first match wins:
  1. a school-year column on the row (if the format has one)
  2. the --school-year command-line option
  3. the file name ('..._2025-26.xlsx', '...2025-2026...', 'fall_2025', 'spring 2026')
"""

from __future__ import annotations

import re
from datetime import date

_FULL = re.compile(r"(?<!\d)(\d{4})\s*[-/–_ ]\s*(\d{4})(?!\d)")
_SHORT = re.compile(r"(?<!\d)(\d{4})\s*[-/–_ ]\s*(\d{2})(?!\d)")
_TWO_TWO = re.compile(r"^(\d{2})\s*[-/–]\s*(\d{2})$")
_FALL = re.compile(r"\b(?:fall|autumn)\s*(\d{4})\b")
_SPRING = re.compile(r"\b(?:spring|winter)\s*(\d{4})\b")


def _fmt(fall: int) -> str:
    return f"{fall}-{(fall + 1) % 100:02d}"


def parse_school_year(text: str, whole_value: bool = True) -> str | None:
    """Return '2025-26' or None. whole_value=False searches inside longer text (file names)."""
    s = text.casefold().replace("_", " ").strip()
    if not s:
        return None
    for pattern in (_FULL, _SHORT):
        for m in pattern.finditer(s):
            fall, second = int(m.group(1)), m.group(2)
            spring = int(second) if len(second) == 4 else None
            if (spring is not None and spring == fall + 1) or (
                spring is None and int(second) == (fall + 1) % 100
            ):
                return _fmt(fall)
    if whole_value:
        m = _TWO_TWO.match(s)
        if m and int(m.group(2)) == (int(m.group(1)) + 1) % 100:
            return _fmt(2000 + int(m.group(1)))
        if re.fullmatch(r"\d{4}", s):  # a bare year on a row: ambiguous, don't guess
            return None
    m = _FALL.search(s)
    if m:
        return _fmt(int(m.group(1)))
    m = _SPRING.search(s)
    if m:
        return _fmt(int(m.group(1)) - 1)
    return None


def school_year_for_date(d: date) -> str:
    """The school year a date falls in: Aug-Dec -> that fall, Jan-Jul -> the previous fall."""
    return _fmt(d.year if d.month >= 8 else d.year - 1)


def fall_year(school_year: str) -> int | None:
    m = re.match(r"^(\d{4})-\d{2}$", school_year or "")
    return int(m.group(1)) if m else None
