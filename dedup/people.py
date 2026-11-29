"""Group records into people, and pick one set of details per person."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from .load import Record


class UnionFind:
    def __init__(self, items):
        self.parent = {x: x for x in items}

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            # keep the smaller id as root so results don't depend on input order
            if rb < ra:
                ra, rb = rb, ra
            self.parent[rb] = ra


@dataclass
class Person:
    person_key: str
    records: list[Record]
    first_name: str
    last_name: str
    dob: date | None
    dob_estimated: bool
    role: str
    school: str
    county: str


def _recency(rec: Record) -> tuple:
    # school_year like "2025-26" sorts correctly as text; blanks sort oldest.
    return (rec.school_year or "", rec.order)


def build_person(key: str, recs: list[Record]) -> Person:
    newest_first = sorted(recs, key=_recency, reverse=True)
    latest = newest_first[0]
    # A real DOB beats an estimated one; among real DOBs the most recent record wins.
    real = [r for r in newest_first if r.dob and not r.dob_estimated]
    est = [r for r in newest_first if r.dob and r.dob_estimated]
    dob_rec = real[0] if real else (est[0] if est else None)
    return Person(
        person_key=key,
        records=newest_first,
        first_name=latest.row["first_name"],
        last_name=latest.row["last_name"],
        dob=dob_rec.dob if dob_rec else None,
        dob_estimated=bool(dob_rec and dob_rec.dob_estimated),
        role=latest.role,  # most recent role
        school=latest.school_display,
        county=latest.county_display,
    )


def group_people(
    records: list[Record], same_pairs: list[tuple[str, str]]
) -> tuple[list[Person], str]:
    """Use person_id when the file has any; otherwise link records in `same_pairs`
    (the 9-10 pairs). Returns the people and a sentence describing which was used."""
    if any(r.person_id for r in records):
        groups: dict[str, list[Record]] = {}
        for r in records:
            groups.setdefault(r.person_id or f"record:{r.record_id}", []).append(r)
        method = "Grouped by person_id from the input file (records without one count as their own person)."
    else:
        uf = UnionFind([r.record_id for r in records])
        for a, b in same_pairs:
            uf.union(a, b)
        groups = {}
        for r in records:
            groups.setdefault(uf.find(r.record_id), []).append(r)
        method = "No person_id in the input, so pairs scoring in the 'almost certain' band are treated as the same person."
    people = [build_person(k, v) for k, v in groups.items()]
    people.sort(key=lambda p: (p.last_name.lower(), p.first_name.lower(), p.person_key))
    return people, method
