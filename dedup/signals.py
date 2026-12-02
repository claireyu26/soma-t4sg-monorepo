"""Signals: compare two records field by field.

Each comparison returns the name of the weight it triggers (looked up in
config.toml [weights]) and a short plain-English phrase for the reasons column.
"""

from __future__ import annotations

from dataclasses import dataclass

import jellyfish
from rapidfuzz.distance import JaroWinkler, OSA

from .config import Config
from .load import Record


@dataclass
class Signal:
    weight: str | None   # key in [weights], or None when the signal is neutral
    reason: str | None   # phrase for the reasons column, or None to stay quiet


# ---------------------------------------------------------------- names

def _phonetic(name: str) -> str:
    return jellyfish.metaphone(name.replace(" ", "")) if name else ""


def name_match(a: str, b: str, cfg: Config, first: bool) -> tuple[str, float]:
    """Classify how two normalized names compare.

    Returns (kind, similarity) where kind is one of:
    missing, exact, typo, nickname, initial, partial, similar, different.
    """
    if not a or not b:
        return "missing", 0.0
    flat_a, flat_b = a.replace(" ", ""), b.replace(" ", "")
    if flat_a == flat_b:
        return "exact", 1.0
    sim = JaroWinkler.similarity(flat_a, flat_b)
    if first:
        if len(flat_a) == 1 or len(flat_b) == 1:
            return ("initial" if flat_a[0] == flat_b[0] else "different"), sim
        if cfg.nicknames.get(flat_a, set()) & cfg.nicknames.get(flat_b, set()):
            return "nickname", sim
    if min(len(flat_a), len(flat_b)) >= cfg.typo_min_length and OSA.distance(flat_a, flat_b) <= 1:
        return "typo", sim
    # Hyphenated / two-part names: "smith jones" vs "jones"
    ta, tb = set(a.split()), set(b.split())
    if (len(ta) > 1 or len(tb) > 1) and (ta <= tb or tb <= ta):
        return "partial", sim
    if sim >= cfg.name_similar or _phonetic(flat_a) == _phonetic(flat_b):
        return "similar", sim
    return "different", sim


def names_signals(a: Record, b: Record, cfg: Config) -> list[Signal]:
    fa, fb = a.row["first_name"], b.row["first_name"]
    la, lb = a.row["last_name"], b.row["last_name"]

    if a.first and a.last and a.first != a.last and a.first == b.last and a.last == b.first:
        return [Signal("names_swapped", f"first and last names swapped ({fa} {la} / {fb} {lb})")]

    last_kind, last_sim = name_match(a.last, b.last, cfg, first=False)
    first_kind, first_sim = name_match(a.first, b.first, cfg, first=True)

    if last_kind == "exact" and first_kind == "exact":
        return [Signal("last_name_exact", "same first and last name"), Signal("first_name_exact", None)]

    out: list[Signal] = []
    out.append({
        "missing": Signal(None, "last name missing on one record"),
        "exact": Signal("last_name_exact", "same last name"),
        "typo": Signal("last_name_typo", f"last names one letter apart ({la} / {lb})"),
        "partial": Signal("last_name_similar", f"last names partly match ({la} / {lb})"),
        "similar": Signal("last_name_similar", f"last names {last_sim:.0%} similar ({la} / {lb})"),
        "different": Signal("last_name_different", f"different last names ({la} / {lb})"),
    }[last_kind])
    out.append({
        "missing": Signal(None, "first name missing on one record"),
        "exact": Signal("first_name_exact", "same first name"),
        "typo": Signal("first_name_typo", f"first names one letter apart ({fa} / {fb})"),
        "nickname": Signal("first_name_nickname", f"first names are nickname matches ({fa} / {fb})"),
        "initial": Signal("first_name_initial", f"first initial matches ({fa} / {fb})"),
        "partial": Signal("first_name_similar", f"first names partly match ({fa} / {fb})"),
        "similar": Signal("first_name_similar", f"first names {first_sim:.0%} similar ({fa} / {fb})"),
        "different": Signal("first_name_different", f"different first names ({fa} / {fb})"),
    }[first_kind])
    return out


# ---------------------------------------------------------------- date of birth

def dob_signal(a: Record, b: Record, cfg: Config) -> Signal:
    if not a.dob and not b.dob:
        return Signal(None, "no date of birth on either record")
    if not a.dob or not b.dob:
        return Signal(None, "date of birth missing on one record")

    if a.dob_estimated or b.dob_estimated:
        gap = abs(a.dob.year - b.dob.year)
        if gap <= cfg.estimated_year_tolerance:
            return Signal(
                "dob_estimated_consistent",
                f"birth years agree ({a.dob.year} / {b.dob.year}) but a DOB is estimated from grade",
            )
        return Signal(
            "dob_estimated_conflict",
            f"birth years differ ({a.dob.year} / {b.dob.year}) but a DOB is estimated from grade",
        )

    sa, sb = a.dob.isoformat(), b.dob.isoformat()
    if a.dob == b.dob:
        return Signal("dob_exact", f"same date of birth ({sa})")
    if a.dob.year == b.dob.year and a.dob.month == b.dob.day and a.dob.day == b.dob.month:
        return Signal("dob_swapped", f"day and month swapped ({sa} / {sb})")
    if sum(x != y for x, y in zip(sa, sb)) == 1:
        return Signal("dob_one_digit", f"dates of birth one digit apart ({sa} / {sb})")
    return Signal("dob_different", f"different dates of birth ({sa} / {sb})")


# ---------------------------------------------------------------- school

def school_signal(a: Record, b: Record, cfg: Config) -> Signal:
    if not a.school or not b.school:
        if a.school or b.school:
            return Signal(None, "school missing on one record")
        return Signal(None, None)
    if a.school == b.school:
        return Signal("school_same", "same school")
    if frozenset((a.school, b.school)) in cfg.feeders:
        return Signal("school_feeder", f"feeder schools ({a.school_display} / {b.school_display})")
    if a.county and b.county:
        if a.county == b.county:
            return Signal("school_same_county", f"different schools, same county ({a.county_display})")
        return Signal("school_different_county", f"different counties ({a.county_display} / {b.county_display})")
    return Signal(None, "different schools")


# ---------------------------------------------------------------- gender, student ID

def gender_signal(a: Record, b: Record, cfg: Config) -> Signal:
    if a.gender == "Unknown" or b.gender == "Unknown":
        return Signal(None, None)
    if a.gender == b.gender:
        return Signal("gender_same", None)
    return Signal("gender_different", "gender differs")


def student_id_signal(a: Record, b: Record, cfg: Config) -> Signal:
    if not a.student_id or not b.student_id:
        return Signal(None, None)
    if a.student_id == b.student_id:
        return Signal("student_id_same", "same student ID")
    same_school = a.school and a.school == b.school
    same_county = a.county and a.county == b.county
    if same_school or same_county:
        where = "school" if same_school else "county"
        return Signal("student_id_conflict", f"different student IDs from the same {where}")
    return Signal(None, None)


def all_signals(a: Record, b: Record, cfg: Config) -> list[Signal]:
    return [
        student_id_signal(a, b, cfg),
        *names_signals(a, b, cfg),
        dob_signal(a, b, cfg),
        school_signal(a, b, cfg),
        gender_signal(a, b, cfg),
    ]
