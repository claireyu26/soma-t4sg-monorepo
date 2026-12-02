"""School rules (project plan > Cleaning rules > School).

1. Every raw value goes through the school alias table (raw text -> official name,
   county). Official names also match themselves, so the table can double as the
   School + County Filter list.
2. We don't guess what abbreviations mean. Values not in the table are left in
   school_raw, flagged school_unmapped, and listed in the report for Mia.
3. Blank school: if the file says which school it is (a "School Name:" box above the
   table, or the format config), fill from that and flag school_from_file; otherwise
   flag school_missing.
4. Abbreviations can be limited to a district (BHS = Bellingham High in Bellingham,
   Brockton High in Brockton); the format config says which district a file is from.
"""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .text import cell_text, squash

ALIAS_COLUMNS = ("raw_value", "school_name", "county")  # plus optional "district" and "notes"


class AliasTableError(ValueError):
    pass


@dataclass(frozen=True)
class School:
    name: str
    county: str


def school_key(text: str) -> str:
    """Normalize for lookup: case, periods, punctuation and spacing don't matter.
    'B.H.S.' == 'bhs', 'Bellingham High School ' == 'bellingham high school'."""
    text = text.casefold().replace("&", " and ").replace(".", "").replace("'", "")
    text = re.sub(r"[^\w\s]|_", " ", text)
    return " ".join(text.split())


class SchoolAliases:
    """raw value -> official school. A row can be limited to one district (optional
    `district` column), because the same abbreviation means different schools in
    different districts: BHS is Bellingham High in Bellingham and Brockton High in Brockton.
    Lookups try the file's district first, then rows with no district."""

    def __init__(self, source: str = ""):
        self._by_key: dict[tuple[str, str], School] = {}
        self._ambiguous_names: set[str] = set()
        self.source = source

    @classmethod
    def load(cls, path: str | Path) -> "SchoolAliases":
        path = Path(path)
        if not path.exists():
            raise AliasTableError(f"School alias table not found: {path}")
        with open(path, newline="", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            cols = [c.strip() for c in (reader.fieldnames or [])]
            missing = [c for c in ALIAS_COLUMNS if c not in cols]
            if missing:
                raise AliasTableError(f"{path}: missing column(s) {missing}; need {list(ALIAS_COLUMNS)}")
            table = cls(source=str(path))
            rows = []
            for line, row in enumerate(reader, start=2):
                row = {k.strip(): (v or "") for k, v in row.items() if k}
                raw, name, county = (squash(row[c]) for c in ALIAS_COLUMNS)
                district = squash(row.get("district", ""))
                if not raw and not name:
                    continue
                if not name:
                    raise AliasTableError(f"{path} line {line}: '{raw}' has no school_name")
                rows.append((line, raw or name, School(name, county), district))
            for line, raw, school, district in rows:
                table.add(raw, school, district, where=f"{path} line {line}")
            # Official names match themselves (in their district, and statewide unless two
            # districts have a school with the same name).
            for line, _, school, district in rows:
                table.add(school.name, school, district, where=f"{path} line {line}", self_alias=True)
                if district:
                    table.add(school.name, school, "", where=f"{path} line {line}", self_alias=True)
        return table

    def add(self, raw: str, school: School, district: str = "", where: str = "", self_alias: bool = False) -> None:
        key = (district.casefold(), school_key(raw))
        existing = self._by_key.get(key)
        if existing is None:
            if key not in self._ambiguous_names:
                self._by_key[key] = school
            return
        if existing == school:
            return
        if self_alias:
            if existing.name == school.name and (not existing.county or not school.county):
                return  # same school listed with and without a county; keep the first
            if not key[0]:  # same official name in two districts: only findable by district
                self._ambiguous_names.add(key)
                del self._by_key[key]
                return
            if existing.name == school.name:
                return
        scope = f" in district '{district}'" if district else ""
        raise AliasTableError(
            f"{where}: '{raw}'{scope} maps to '{school.name}' ({school.county or 'no county'}) but "
            f"already maps to '{existing.name}' ({existing.county or 'no county'})"
        )

    def lookup(self, raw: str, district: str = "") -> School | None:
        key = school_key(raw)
        if district:
            hit = self._by_key.get((district.casefold(), key))
            if hit:
                return hit
        return self._by_key.get(("", key))

    def __len__(self) -> int:
        return len(self._by_key)


@dataclass
class SchoolResult:
    school_name: str
    school_raw: str
    county: str
    flags: list[str] = field(default_factory=list)
    unmapped_value: str = ""  # the value Mia needs to add to the alias table, if any


def clean_school(
    value: Any, aliases: SchoolAliases, file_default: str = "", district: str = ""
) -> SchoolResult:
    raw = cell_text(value)
    if squash(raw):
        hit = aliases.lookup(raw, district)
        if hit:
            return SchoolResult(hit.name, raw, hit.county)
        return SchoolResult("", raw, "", ["school_unmapped"], unmapped_value=squash(raw))
    if file_default:
        hit = aliases.lookup(file_default, district)
        if hit:
            return SchoolResult(hit.name, raw, hit.county, ["school_from_file"])
        return SchoolResult("", raw, "", ["school_from_file", "school_unmapped"], unmapped_value=file_default)
    return SchoolResult("", raw, "", ["school_missing"])
