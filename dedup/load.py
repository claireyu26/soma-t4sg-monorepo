"""Read a participants_clean.csv and check it against the shared contract."""

from __future__ import annotations

import csv
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from .normalize import norm_id, norm_name, norm_text

# From the shared contract (participants_clean.csv = the proposed standard schema).
CONTRACT_COLUMNS = [
    "record_id", "first_name", "last_name", "full_name_raw", "name_key",
    "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
    "school_name", "school_raw", "county", "student_id", "event",
    "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
]
GENDERS = {"Male", "Female", "Other", "Unknown"}
ROLES = {"Athlete", "Unified Partner", "Unknown"}


class InputError(ValueError):
    pass


@dataclass
class Record:
    """One participants_clean row, plus normalized fields used for matching."""

    row: dict[str, str]
    record_id: str
    first: str               # normalized first name
    last: str                # normalized last name
    dob: date | None
    dob_estimated: bool
    gender: str
    role: str
    school: str              # normalized school name (falls back to raw)
    school_display: str
    county: str              # normalized county
    county_display: str
    student_id: str
    person_id: str
    school_year: str
    order: int               # position in the file (tie-breaker for "most recent")
    warnings: list[str] = field(default_factory=list)

    @property
    def birth_year(self) -> int | None:
        return self.dob.year if self.dob else None


def read_participants(path: Path | str, warn=None) -> list[Record]:
    """Read and validate. Raises InputError for problems we can't work around;
    small value problems are reported through `warn` and the value is ignored."""
    path = Path(path)
    if warn is None:
        def warn(msg: str) -> None:
            print(f"warning: {msg}", file=sys.stderr)

    with path.open(newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        header = reader.fieldnames or []
        missing = [c for c in CONTRACT_COLUMNS if c not in header]
        if missing:
            raise InputError(f"{path.name} is missing contract columns: {missing}")
        extra = [c for c in header if c not in CONTRACT_COLUMNS]
        if extra:
            warn(f"ignoring columns that aren't in the contract: {extra}")
        rows = list(reader)

    records: list[Record] = []
    seen: dict[str, int] = {}
    problems: dict[str, int] = {}

    def note(kind: str) -> None:
        problems[kind] = problems.get(kind, 0) + 1

    for i, row in enumerate(rows):
        line = i + 2  # header is line 1
        row = {k: (v or "").strip() for k, v in row.items() if k in CONTRACT_COLUMNS}
        rid = row["record_id"]
        if not rid:
            raise InputError(f"line {line}: record_id is blank")
        if rid in seen:
            raise InputError(
                f"record_id {rid} appears twice (lines {seen[rid]} and {line}); "
                "record_ids must be unique within the file"
            )
        seen[rid] = line

        dob = None
        if row["dob"]:
            try:
                dob = date.fromisoformat(row["dob"])
            except ValueError:
                note("dob not YYYY-MM-DD (treated as missing)")
        est_raw = row["dob_is_estimated"].lower()
        if est_raw not in ("true", "false", ""):
            note("dob_is_estimated not true/false (treated as false)")
        gender = row["gender"] if row["gender"] in GENDERS else "Unknown"
        if row["gender"] and row["gender"] not in GENDERS:
            note("gender not in contract list (treated as Unknown)")
        role = row["role"] if row["role"] in ROLES else "Unknown"
        if row["role"] and row["role"] not in ROLES:
            note("role not in contract list (treated as Unknown)")

        school_display = row["school_name"] or row["school_raw"]
        records.append(
            Record(
                row=row,
                record_id=rid,
                first=norm_name(row["first_name"]),
                last=norm_name(row["last_name"]),
                dob=dob,
                dob_estimated=est_raw == "true",
                gender=gender,
                role=role,
                school=norm_text(school_display),
                school_display=school_display,
                county=norm_text(row["county"]),
                county_display=row["county"],
                student_id=norm_id(row["student_id"]),
                person_id=row["person_id"],
                school_year=row["school_year"],
                order=i,
            )
        )

    for kind, n in problems.items():
        warn(f"{n} row(s): {kind}")
    return records
