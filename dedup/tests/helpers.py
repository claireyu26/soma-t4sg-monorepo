"""Build tiny contract-valid participants files for tests."""

from __future__ import annotations

import csv
from pathlib import Path

from dedup.load import CONTRACT_COLUMNS, read_participants

DEFAULTS = {
    "first_name": "Jordan", "last_name": "Rivera", "full_name_raw": "Jordan Rivera",
    "name_key": "jordan rivera", "dob": "2008-03-14", "dob_is_estimated": "false",
    "dob_raw": "3/14/08", "grade": "12", "gender": "Male", "role": "Athlete",
    "school_name": "Riverbend Regional High School", "school_raw": "RRHS", "county": "Worcester",
    "student_id": "", "event": "Special Games 2025", "school_year": "2025-26",
    "source_file": "riverbend.xlsx", "source_row": "2", "cleaning_flags": "", "person_id": "",
}


def write_csv(path: Path, rows: list[dict], columns: list[str] = CONTRACT_COLUMNS) -> Path:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
        w.writeheader()
        for i, r in enumerate(rows, 1):
            w.writerow({**DEFAULTS, "record_id": f"rec_{i:06d}", **r})
    return path


def records(tmp_path: Path, *rows: dict):
    return read_participants(write_csv(tmp_path / "p.csv", list(rows)), warn=lambda m: None)
