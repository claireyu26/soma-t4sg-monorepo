"""Clean one roster row into one participants_clean row by applying every field rule."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from .contract import FLAG_SEPARATOR
from .rules.categories import clean_gender, clean_role
from .rules.dates import estimate_dob, is_placeholder_date, parse_dob
from .rules.grades import clean_grade
from .rules.names import clean_full_name, clean_name_parts, name_key
from .rules.school_year import fall_year, parse_school_year
from .rules.schools import SchoolAliases, clean_school
from .rules.text import cell_text, header_key, squash

# Extra raw values kept next to participants_clean.csv (joined on record_id), for the
# fields whose raw value has no column in the contract. Names, DOB and school already
# have *_raw columns in the contract itself.
RAW_SIDECAR_COLUMNS = [
    "record_id", "source_file", "source_row",
    "grade_raw", "gender_raw", "role_raw", "event_raw", "school_year_raw",
]

_FOOTER = re.compile(r"^(?:grand\s+)?(?:total|totals|count|number of|# of)\b", re.IGNORECASE)


@dataclass
class FileContext:
    """Everything known about the table a row comes from."""

    source_file: str  # path relative to the input folder ('book.xlsx#Tab' for multi-table files)
    today: date
    school_year: str = ""  # table-level school year ('' if unknown)
    default_school: str = ""  # from a "School Name:" box or the config
    default_school_flags: list[str] = field(default_factory=list)  # extra flags when it's used
    default_event: str = ""
    default_role: str = ""
    district: str = ""
    name_order: str = "first_last"
    value_maps: dict[str, dict[str, str]] = field(default_factory=dict)
    dob_1031_is_placeholder: bool = False
    extra_flags: list[str] = field(default_factory=list)  # added to every row
    name_header_keys: frozenset[str] = frozenset()  # to spot repeated header rows


@dataclass
class Cleaned:
    row: dict[str, str]
    raw: dict[str, str]
    unmapped_school: str = ""


@dataclass
class Skipped:
    reason: str


def make_record_id(source_file: str, source_row: int) -> str:
    """Stable id from where the row came from, so re-running ingest on the same files gives
    the same ids (and review decisions keyed on them still apply). Contains no PII."""
    digest = hashlib.sha1(f"{source_file}|{source_row}".encode("utf-8")).hexdigest()
    return f"rec_{digest[:10]}"


def _dedupe(flags: list[str]) -> list[str]:
    return list(dict.fromkeys(flags))


def clean_record(
    values: dict[str, Any], source_row: int, ctx: FileContext, aliases: SchoolAliases
) -> Cleaned | Skipped | None:
    """`values` holds the row's cells for each detected field. Returns Cleaned, Skipped
    (row left out, with a reason), or None for a blank row."""
    if all(not squash(cell_text(v)) for v in values.values()):
        return None
    flags: list[str] = []

    # --- names ---------------------------------------------------------------
    if "full_name" in values:
        full_raw = cell_text(values.get("full_name"))
        name_cells = [full_raw]
        names = clean_full_name(full_raw, ctx.name_order)
    else:
        first_raw, last_raw = cell_text(values.get("first_name")), cell_text(values.get("last_name"))
        name_cells = [first_raw, last_raw]
        full_raw = " ".join(p for p in (first_raw, last_raw) if p)
        names = clean_name_parts(first_raw, last_raw)

    if _FOOTER.match(squash(" ".join(name_cells))):
        return Skipped("non_student_row")
    if any(header_key(c) in ctx.name_header_keys for c in name_cells if squash(c)):
        return Skipped("repeated_header")
    if not names.first and not names.last:
        return Skipped("no_name")
    if not names.first or not names.last:
        return Skipped("one_name_part")
    flags += names.flags

    # --- school year (needed by the DOB placeholder rule) ----------------------
    sy_raw = cell_text(values.get("school_year"))
    sy_flags: list[str] = []
    if squash(sy_raw):
        school_year = parse_school_year(sy_raw) or ""
        if not school_year:
            school_year = squash(sy_raw)
            sy_flags.append("school_year_unrecognized")
    else:
        school_year = ctx.school_year
        if not school_year:
            sy_flags.append("school_year_missing")

    # --- grade, then DOB ----------------------------------------------------------
    grade = clean_grade(values.get("grade"), ctx.value_maps.get("grade"))
    dob_result = parse_dob(values.get("dob"), ctx.today)
    flags += dob_result.flags
    dob, estimated = dob_result.dob, False
    if dob is not None and ctx.dob_1031_is_placeholder and is_placeholder_date(dob):
        estimated = True
        flags.append("dob_1031_assumed_placeholder")
    if dob is None:
        guess = estimate_dob(grade.number, fall_year(school_year))
        if guess is not None:
            dob, estimated = guess, True
            flags.append("dob_estimated_from_grade")
        elif not squash(dob_result.raw):
            flags.append("dob_missing")
    flags += grade.flags

    # --- gender, role, school -------------------------------------------------
    gender, g_flags = clean_gender(values.get("gender"), ctx.value_maps.get("gender"))
    role, r_flags = clean_role(values.get("role"), ctx.value_maps.get("role"), ctx.default_role)
    school = clean_school(values.get("school"), aliases, ctx.default_school, ctx.district)
    if "school_from_file" in school.flags:
        school.flags += ctx.default_school_flags
    flags += g_flags + r_flags + school.flags + sy_flags + ctx.extra_flags

    event = squash(cell_text(values.get("event"))) or ctx.default_event
    record_id = make_record_id(ctx.source_file, source_row)

    row = {
        "record_id": record_id,
        "first_name": names.first,
        "last_name": names.last,
        "full_name_raw": full_raw,
        "name_key": name_key(names.first, names.last),
        "dob": dob.isoformat() if dob else "",
        "dob_is_estimated": "true" if estimated else "false",
        "dob_raw": dob_result.raw,
        "grade": grade.grade,
        "gender": gender,
        "role": role,
        "school_name": school.school_name,
        "school_raw": school.school_raw,
        "county": school.county,
        "student_id": squash(cell_text(values.get("student_id"))),
        "event": event,
        "school_year": school_year,
        "source_file": ctx.source_file,
        "source_row": str(source_row),
        "cleaning_flags": FLAG_SEPARATOR.join(_dedupe(flags)),
        "person_id": "",
    }
    raw = {
        "record_id": record_id,
        "source_file": ctx.source_file,
        "source_row": str(source_row),
        "grade_raw": cell_text(values.get("grade")),
        "gender_raw": cell_text(values.get("gender")),
        "role_raw": cell_text(values.get("role")),
        "event_raw": cell_text(values.get("event")),
        "school_year_raw": sy_raw,
    }
    return Cleaned(row, raw, school.unmapped_value)
