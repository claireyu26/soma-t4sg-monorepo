"""Find the roster table in a sheet and work out what each column holds. No setup needed.

1. Header row: the row (within the first 30) that names the most roster fields and
   includes a name column. Title rows, blank rows and "School Name: ..." boxes above it
   are fine.
2. Columns: each header is recognized from many spellings ("DOB", "D.O.B", "Date of
   Birth (MM/DD/YY)", "Birthdate"...). Columns we never keep (teacher, parent, phone,
   email, shirt size, notes, ...) are never mapped, even if they contain "name".
3. Columns with a blank or unfamiliar header are recognized from their contents: dates
   of birth, M/F, Athlete/Partner codes, grades.
4. Info written above the table: "School Name:", "Unified Sport Program:" / "Sport:",
   and a school year or a date (event date, due date) that tells us the school year.

A format config can still force a column or the header row, but it's optional.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from .rules.categories import GENDER_MAP, ROLE_AMBIGUOUS, ROLE_MAP, norm_token
from .rules.dates import parse_dob
from .rules.grades import clean_grade
from .rules.school_year import parse_school_year, school_year_for_date
from .rules.text import cell_text, header_key, squash

FIELDS = (
    "full_name", "first_name", "last_name", "dob", "grade", "gender", "role",
    "school", "student_id", "event", "school_year",
)
HEADER_SEARCH_ROWS = 30

# Headers we never map, even when they contain a field word ("Classroom Teacher Name").
NEVER = re.compile(
    r"\b(?:teacher|teachers|classroom|parent|parents|guardian|guardians|coach|coaches|emergency|"
    r"contact|phone|cell|mobile|email|mail|address|street|city|town|zip|shirt|size|medical|"
    r"medication|medications|allergy|allergies|note|notes|comment|comments|homeroom|timestamp|"
    r"participate|participation|lead|staff|signature|waiver|consent|permission|photo|media|"
    r"transportation|bus|insurance|doctor|physician|diagnosis|disability|age|ages|bib|tshirt)\b"
)
_NAME_WORDS = {
    "student", "students", "athlete", "athletes", "participant", "participants", "player", "players",
    "kid", "kids", "child", "children",
}
_GENDER_HEADERS = {"m f", "mf", "m or f", "male female", "m f x", "boy girl", "b g"}
_ROLE_HEADERS = {"ath up", "a p", "a up", "type", "participant type", "athlete type"}
_GRADE_HEADERS = {"gr", "grd", "gr level", "yr in school"}
_ID_HEADERS = {"student no", "student num", "student number", "student", "id number", "id no"}


def classify_header(text: Any) -> tuple[str, float] | None:
    """Which field a header names, with a confidence score, or None."""
    h = header_key(text)
    if not h or NEVER.search(h):
        return None
    w = set(h.split())
    if "school" in w and "year" in w or h in ("sy", "school yr"):
        return "school_year", 1.0
    if "birth" in h or w & {"dob", "birthdate", "birthday", "bday", "born"} or h.startswith("d o b"):
        return "dob", 1.0
    if "first" in w and "last" in w:  # "Last Name, First Name", "Name (Last, First)"
        return "full_name", 0.9
    if w & {"first", "given", "fname", "forename"}:
        return "first_name", 1.0
    if w & {"last", "surname", "lname"} or {"family", "name"} <= w:
        return "last_name", 1.0
    if "school" in w or w & {"building", "campus"}:
        return "school", 1.0
    if "name" in w or h in _NAME_WORDS:
        if w & {"event", "sport", "program", "team", "activity"}:
            return "event", 0.8
        return "full_name", 0.8 if "name" in w else 0.6
    if w & {"gender", "sex"} or h in _GENDER_HEADERS:
        return "gender", 1.0
    if w & {"athlete", "athletes", "partner", "partners", "role"} or h in _ROLE_HEADERS:
        return "role", 1.0
    if w & {"grade", "grades", "grd"} or h in _GRADE_HEADERS:
        return "grade", 1.0
    if w & {"id", "sasid", "lasid"} or h in _ID_HEADERS:
        return "student_id", 1.0
    if w & {"sport", "sports", "event", "events", "program", "activity", "team"}:
        return "event", 0.9
    return None


def _has_name(fields: dict) -> bool:
    return "full_name" in fields or ("first_name" in fields and "last_name" in fields)


# ---------------------------------------------------------------------------
# Recognizing a column from its contents
# ---------------------------------------------------------------------------


def _is_counter(texts: list[str]) -> bool:
    """1, 2, 3, ... (a row-number column)."""
    try:
        nums = [int(float(t)) for t in texts]
    except ValueError:
        return False
    return nums == list(range(nums[0], nums[0] + len(nums)))


def infer_from_values(values: list[Any], today: date) -> str | None:
    """Guess a column's field from what's in it. Only confident matches count."""
    present = [v for v in values if squash(cell_text(v))]
    if len(present) < 3 or len(present) < 0.5 * len(values):
        return None
    n = len(present)

    def share(pred) -> float:
        return sum(1 for v in present if pred(v)) / n

    def looks_like_dob(v: Any) -> bool:
        # Bare numbers could be IDs, so only real date cells or written dates count.
        if isinstance(v, (int, float)) or re.fullmatch(r"\s*\d+(\.0+)?\s*", cell_text(v)):
            return False
        r = parse_dob(v, today)
        return r.dob is not None and "dob_implausible" not in r.flags

    if share(looks_like_dob) >= 0.8:
        return "dob"
    if share(lambda v: norm_token(v) in GENDER_MAP) >= 0.9:
        return "gender"
    if share(lambda v: norm_token(v) in ROLE_MAP or norm_token(v) in ROLE_AMBIGUOUS) >= 0.9:
        return "role"
    texts = [squash(cell_text(v)) for v in present]
    if not _is_counter(texts) and len(set(texts)) > 1:
        def grade_like(v: Any) -> bool:
            g = clean_grade(v)
            return g.number is not None or g.flags == ["grade_12plus"]
        if share(grade_like) >= 0.9:
            return "grade"
    return None


# ---------------------------------------------------------------------------
# Info written above the table
# ---------------------------------------------------------------------------

SCHOOL_LABELS = {"school name", "school", "name of school", "school site", "site"}
EVENT_LABELS = {
    "unified sport program", "unified sports program", "sport program", "sport", "sports",
    "event", "event name", "program", "program name", "activity", "unified sport",
}
SCHOOL_YEAR_LABELS = {"school year", "sy"}
_DATE_IN_TEXT = re.compile(r"(?<![\d/])\d{1,2}/\d{1,2}/(?:\d{4}|\d{2})(?![\d/])")


@dataclass
class SheetInfo:
    school: str = ""
    event: str = ""
    school_year: str = ""
    school_year_from: str = ""  # the text the school year was read from


def read_sheet_info(rows_above: list[list[Any]], today: date) -> SheetInfo:
    info = SheetInfo()
    first_date: tuple[date, str] | None = None
    for row in rows_above:
        for j, cell in enumerate(row):
            text = cell_text(cell)
            if not squash(text):
                continue
            label, sep, rest = text.partition(":")
            key = header_key(label)
            value = squash(rest) if sep else ""
            if not value:
                value = next((squash(cell_text(c)) for c in row[j + 1:] if squash(cell_text(c))), "")
            if value and key in SCHOOL_LABELS and not info.school:
                info.school = value
            elif value and key in EVENT_LABELS and not info.event:
                info.event = value
            elif value and key in SCHOOL_YEAR_LABELS and not info.school_year:
                sy = parse_school_year(value)
                if sy:
                    info.school_year, info.school_year_from = sy, squash(text + " " + value)
            if not info.school_year:
                sy = parse_school_year(text, whole_value=False)
                if sy:
                    info.school_year, info.school_year_from = sy, squash(text)
            if first_date is None:
                if isinstance(cell, datetime):
                    first_date = (cell.date(), text)
                elif isinstance(cell, date):
                    first_date = (cell, text)
                else:
                    m = _DATE_IN_TEXT.search(text)
                    d = parse_dob(m.group(), today).dob if m else None
                    if d:
                        first_date = (d, squash(text))
    if not info.school_year and first_date:
        info.school_year = school_year_for_date(first_date[0])
        info.school_year_from = first_date[1]
    return info


# ---------------------------------------------------------------------------
# Putting it together
# ---------------------------------------------------------------------------


def column_letter(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


@dataclass
class Layout:
    header_index: int  # 0-based row index of the header
    columns: dict[str, int]  # field -> 0-based column index
    how: dict[str, str]  # field -> how it was recognized, for the report
    headers: list[str]  # header text as written, per column
    dropped: list[str]  # headers of columns we don't keep
    info: SheetInfo = field(default_factory=SheetInfo)


def _header_fields(row: list[Any]) -> dict[str, tuple[int, float]]:
    found: dict[str, tuple[int, float]] = {}
    for j, cell in enumerate(row):
        c = classify_header(cell)
        if c and (c[0] not in found or c[1] > found[c[0]][1]):
            found[c[0]] = (j, c[1])
    return found


def find_header_row(rows: list[list[Any]], forced: int | None = None) -> int | None:
    """0-based index of the header row, or None if no row looks like a roster header."""
    if forced:
        return forced - 1 if forced - 1 < len(rows) and _has_name(_header_fields(rows[forced - 1])) else None
    best, best_score = None, 0
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        found = _header_fields(row)
        score = len(found) if _has_name(found) else 0
        if score > best_score:
            best, best_score = i, score
    return best


def detect_layout(
    rows: list[list[Any]],
    today: date,
    overrides: dict[str, list[str]] | None = None,
    header_row: int | None = None,
) -> Layout | None:
    """Find the header and map columns. None if the sheet has no roster table."""
    overrides = overrides or {}
    idx = find_header_row(rows, header_row)
    if idx is None and overrides:  # a config may name the columns outright
        wanted = {header_key(a) for alts in overrides.values() for a in alts}
        idx = next((i for i, r in enumerate(rows[:HEADER_SEARCH_ROWS]) if wanted & {header_key(c) for c in r}), None)
    if idx is None:
        return None
    header = rows[idx]
    headers = [squash(cell_text(c)) for c in header]
    keys = [header_key(c) for c in header]
    data = [r for r in rows[idx + 1:] if any(squash(cell_text(c)) for c in r)]

    columns: dict[str, int] = {}
    how: dict[str, str] = {}
    for fld, alternatives in overrides.items():  # 1. config overrides
        for alt in alternatives:
            if header_key(alt) in keys:
                columns[fld] = keys.index(header_key(alt))
                how[fld] = f"'{headers[columns[fld]]}' (set in config)"
                break

    best: dict[str, tuple[int, float]] = {}  # 2. header text
    unknown: list[int] = []
    for j, cell in enumerate(header):
        if j in columns.values():
            continue
        c = classify_header(cell)
        if c is None:
            if not NEVER.search(keys[j]):
                unknown.append(j)
            continue
        fld, score = c
        if fld not in columns and (fld not in best or score > best[fld][1]):
            best[fld] = (j, score)
    for fld, (j, _) in best.items():
        columns[fld] = j
        how[fld] = f"'{headers[j]}'"
    width = max((len(r) for r in data), default=len(header))
    unknown += [j for j in range(len(header), width)]  # data past the last header cell

    if "first_name" in columns and "last_name" in columns:
        columns.pop("full_name", None)
    elif "full_name" in columns:
        for part in ("first_name", "last_name"):
            columns.pop(part, None)
    if not _has_name(columns):
        return None
    for fld in list(how):
        if fld not in columns:
            del how[fld]

    for j in unknown:  # 3. contents
        if j in columns.values():
            continue
        found = infer_from_values([r[j] if j < len(r) else None for r in data], today)
        if found and found not in columns:
            columns[found] = j
            label = f"'{headers[j]}'" if j < len(headers) and headers[j] else "no header"
            how[found] = f"contents of column {column_letter(j)} ({label})"

    used = set(columns.values())
    dropped = [h for j, h in enumerate(headers) if h and j not in used]
    return Layout(idx, columns, how, headers, dropped, read_sheet_info(rows[:idx], today))


# ---------------------------------------------------------------------------
# Tab name vs "School Name:" sanity check
# ---------------------------------------------------------------------------

_GENERIC_WORDS = {
    "school", "schools", "elementary", "elem", "middle", "high", "ms", "hs", "es", "academy",
    "the", "of", "and", "roster", "public", "k", "8", "k8", "upper", "lower", "jr", "sr",
}


def tab_matches_school(tab_name: str, school: str) -> bool:
    """False when a tab named after one school says another school in its "School Name:"
    box (copy-pasted tabs). Tabs with generic names ('Sheet1') always pass."""
    tab = header_key(tab_name)
    if not tab or re.fullmatch(r"(?:sheet|tab|table|text)\s*\d*", tab):
        return True
    distinctive = [w for w in tab.split() if w not in _GENERIC_WORDS]
    if not distinctive:
        return True
    school_words = header_key(school).split()
    if any(w in school_words for w in distinctive):
        return True
    initials = "".join(w[0] for w in school_words if w)
    return len(tab.replace(" ", "")) >= 2 and initials.startswith(tab.replace(" ", ""))
