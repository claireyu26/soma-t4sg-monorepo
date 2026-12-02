"""Date-of-birth rules (project plan > Cleaning rules > Date of birth).

1. Accept 3/14/2008, 03-14-08, 2008-03-14, March 14 2008, Excel serial numbers and
   real Excel date cells. Output YYYY-MM-DD.
2. US order (month first) is assumed. If the first number is over 12 it can only be
   a day, so the date is read day-first and flagged (never swapped silently).
3. Two-digit years: 19YY if YY is after this year's two digits, else 20YY. Flagged.
4. Sanity check: age today outside 3-30 keeps the value but flags dob_implausible.
5. Placeholder: no DOB but a known grade -> 10/31 of (fall year - grade - 5),
   dob_is_estimated = true.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from .text import cell_text

EXCEL_EPOCH = date(1899, 12, 30)  # Excel's day 0 (accounts for its 1900 leap-year bug)
MIN_AGE, MAX_AGE = 3, 30
PLACEHOLDER_MONTH, PLACEHOLDER_DAY = 10, 31

MONTHS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9, "oct": 10, "october": 10,
    "nov": 11, "november": 11, "dec": 12, "december": 12,
}

_TIME_SUFFIX = re.compile(r"^(\S+)[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?$")
_DIGITS = re.compile(r"^\d+(?:\.0+)?$")
_ISO = re.compile(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$")
_NUMERIC = re.compile(r"^(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})$")
_MONTH_FIRST = re.compile(r"^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4}|\d{2})$")
_DAY_FIRST = re.compile(r"^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4}|\d{2})$")


@dataclass
class DobResult:
    dob: date | None
    raw: str
    flags: list[str] = field(default_factory=list)


def century_for(two_digit_year: int, today: date) -> int:
    """Pick 19YY or 20YY for a 2-digit year (rule 3)."""
    return 1900 + two_digit_year if two_digit_year > today.year % 100 else 2000 + two_digit_year


def age_on(dob: date, today: date) -> int:
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _safe_date(y: int, m: int, d: int) -> date | None:
    try:
        return date(y, m, d)
    except ValueError:
        return None


def _from_serial(n: int) -> date | None:
    if 10000 <= n <= 99999:  # 1927-05-18 .. 2173-10-14; covers any plausible birth date
        return EXCEL_EPOCH + timedelta(days=n)
    return None


def _year(text: str, today: date, flags: list[str]) -> int:
    if len(text) == 2:
        flags.append("dob_2digit_year")
        return century_for(int(text), today)
    return int(text)


def _parse_text(text: str, today: date) -> tuple[date | None, list[str]]:
    flags: list[str] = []
    s = text.strip()
    m = _TIME_SUFFIX.match(s)
    if m:
        s = m.group(1)

    if _DIGITS.match(s):
        digits = s.split(".")[0]
        if len(digits) == 5:
            return _from_serial(int(digits)), flags
        if len(digits) == 8:
            y, mo, d = int(digits[:4]), int(digits[4:6]), int(digits[6:])
            if 1900 <= y <= today.year and (parsed := _safe_date(y, mo, d)):
                return parsed, flags
            mo, d, y = int(digits[:2]), int(digits[2:4]), int(digits[4:])
            return _safe_date(y, mo, d), flags
        return None, flags

    m = _ISO.match(s)
    if m:
        return _safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3))), flags

    m = _NUMERIC.match(s)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        y = _year(m.group(3), today, flags)
        if a <= 12:
            return _safe_date(y, a, b), flags
        if b <= 12:  # first number can't be a month, so it's the day
            flags.append("dob_day_month_swapped")
            return _safe_date(y, b, a), flags
        return None, flags

    words = re.sub(r"[,./\-]", " ", s.lower())
    words = " ".join(words.split())
    m = _MONTH_FIRST.match(words)
    if m and m.group(1) in MONTHS:
        y = _year(m.group(3), today, flags)
        return _safe_date(y, MONTHS[m.group(1)], int(m.group(2))), flags
    m = _DAY_FIRST.match(words)
    if m and m.group(2) in MONTHS:
        y = _year(m.group(3), today, flags)
        return _safe_date(y, MONTHS[m.group(2)], int(m.group(1))), flags
    return None, flags


def parse_dob(value: Any, today: date) -> DobResult:
    """Parse a DOB cell. Never raises: unreadable values come back with dob_unparsed."""
    raw = cell_text(value)
    if not raw.strip():
        return DobResult(None, raw)

    flags: list[str] = []
    if isinstance(value, datetime):
        dob: date | None = value.date()
    elif isinstance(value, date):
        dob = value
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        dob = _from_serial(int(value)) if float(value).is_integer() else None
    else:
        dob, flags = _parse_text(raw, today)

    if dob is None:
        return DobResult(None, raw, [f for f in flags if f != "dob_2digit_year"] + ["dob_unparsed"])
    age = age_on(dob, today)
    if not MIN_AGE <= age <= MAX_AGE:
        flags.append("dob_implausible")
    return DobResult(dob, raw, flags)


def estimate_dob(grade_number: int | None, fall_year: int | None) -> date | None:
    """10/31 placeholder from grade (K = 0, PK = -1) and the school year's fall year."""
    if grade_number is None or fall_year is None:
        return None
    return date(fall_year - grade_number - 5, PLACEHOLDER_MONTH, PLACEHOLDER_DAY)


def is_placeholder_date(dob: date) -> bool:
    return (dob.month, dob.day) == (PLACEHOLDER_MONTH, PLACEHOLDER_DAY)
