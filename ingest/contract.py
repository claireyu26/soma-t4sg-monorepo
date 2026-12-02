"""The participants_clean.csv contract, and a validator for it.

Column names, order and allowed values come from the "Proposed standard schema"
table in the project plan. If contract/ changes, change this file to match.

Run it on any file to check it:

    python -m ingest.contract output/participants_clean.csv
"""

from __future__ import annotations

import csv
import re
import sys
from datetime import date
from pathlib import Path

PARTICIPANT_COLUMNS: list[str] = [
    "record_id",
    "first_name",
    "last_name",
    "full_name_raw",
    "name_key",
    "dob",
    "dob_is_estimated",
    "dob_raw",
    "grade",
    "gender",
    "role",
    "school_name",
    "school_raw",
    "county",
    "student_id",
    "event",
    "school_year",
    "source_file",
    "source_row",
    "cleaning_flags",
    "person_id",
]

REQUIRED_COLUMNS: set[str] = {
    "record_id",
    "first_name",
    "last_name",
    "full_name_raw",
    "name_key",
    "dob_is_estimated",
    "gender",
    "role",
    "source_file",
    "source_row",
}

GENDERS = ("Male", "Female", "Other", "Unknown")
ROLES = ("Athlete", "Unified Partner", "Unknown")
BOOLEANS = ("true", "false")
FLAG_SEPARATOR = ";"

_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_FLAG_TOKEN = re.compile(r"^[a-z0-9_]+$")


def validate_rows(header: list[str], rows: list[dict[str, str]], max_errors: int = 50) -> list[str]:
    """Check a parsed participants_clean table. Returns a list of problems (empty = valid)."""
    errors: list[str] = []

    if header != PARTICIPANT_COLUMNS:
        missing = [c for c in PARTICIPANT_COLUMNS if c not in header]
        extra = [c for c in header if c not in PARTICIPANT_COLUMNS]
        detail = []
        if missing:
            detail.append(f"missing {missing}")
        if extra:
            detail.append(f"unexpected {extra}")
        if not missing and not extra:
            detail.append("columns are out of order")
        errors.append("header doesn't match the contract: " + "; ".join(detail))
        return errors

    seen_ids: set[str] = set()
    for i, row in enumerate(rows, start=2):  # line 1 is the header
        where = f"line {i}"
        for col in REQUIRED_COLUMNS:
            if not (row.get(col) or "").strip():
                errors.append(f"{where}: required column '{col}' is empty")
        rid = row.get("record_id", "")
        if rid in seen_ids:
            errors.append(f"{where}: duplicate record_id {rid}")
        seen_ids.add(rid)

        if row["gender"] not in GENDERS:
            errors.append(f"{where}: gender '{row['gender']}' not in {GENDERS}")
        if row["role"] not in ROLES:
            errors.append(f"{where}: role '{row['role']}' not in {ROLES}")
        if row["dob_is_estimated"] not in BOOLEANS:
            errors.append(f"{where}: dob_is_estimated '{row['dob_is_estimated']}' not true/false")

        dob = row["dob"]
        if dob:
            if not _ISO_DATE.match(dob):
                errors.append(f"{where}: dob '{dob}' isn't YYYY-MM-DD")
            else:
                try:
                    date.fromisoformat(dob)
                except ValueError:
                    errors.append(f"{where}: dob '{dob}' isn't a real date")
        elif row["dob_is_estimated"] == "true":
            errors.append(f"{where}: dob_is_estimated is true but dob is empty")

        if not row["source_row"].isdigit() or int(row["source_row"]) < 1:
            errors.append(f"{where}: source_row '{row['source_row']}' isn't a positive whole number")

        flags = row["cleaning_flags"]
        if flags:
            for token in flags.split(FLAG_SEPARATOR):
                if not _FLAG_TOKEN.match(token):
                    errors.append(f"{where}: bad cleaning flag '{token}' (flags are separated by ';')")

        if len(errors) >= max_errors:
            errors.append("... stopping after too many errors")
            break
    return errors


def validate_file(path: str | Path) -> list[str]:
    """Validate a participants_clean.csv file on disk."""
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        header = list(reader.fieldnames or [])
        rows = list(reader)
    return validate_rows(header, rows)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        print("usage: python -m ingest.contract <participants_clean.csv>")
        return 1
    errors = validate_file(argv[0])
    if errors:
        print(f"{argv[0]}: {len(errors)} problem(s)")
        for e in errors:
            print("  - " + e)
        return 1
    print(f"{argv[0]}: OK, matches the participants_clean contract")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
