#!/usr/bin/env python3
"""Generate SYNTHETIC (fake) sample data for the SOMA review app (SWE 3).

Every person here is made up. Nothing is derived from real rosters.

Outputs (next to this script):
  participants_clean.csv     contract-valid participants table (~170 rows)
  match_candidates.csv       41 scored pairs across all score ranges (shuffled order)
  answer_key.csv             the "right" decision for every pair + scenario label
  expected_person_groups.csv record groups that should share one person_id
                             if every pair is decided as in the answer key
  decisions_example.csv      a small audit log with same / different / undo rows
  invalid/                   deliberately broken files for validation tests

Run:  python samples/synthetic/app/generate_app_samples.py
Output is deterministic (fixed seed), so re-running gives identical files.
"""
from __future__ import annotations

import csv
import random
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

SEED = 20251117
OUT = Path(__file__).resolve().parent
rng = random.Random(SEED)

PARTICIPANT_COLUMNS = [
    "record_id", "first_name", "last_name", "full_name_raw", "name_key",
    "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
    "school_name", "school_raw", "county", "student_id", "event",
    "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
]
MATCH_COLUMNS = ["record_a", "record_b", "score", "reasons"]
DECISION_COLUMNS = ["record_a", "record_b", "decision", "reviewed_by", "reviewed_at"]


# --------------------------------------------------------------------------- #
# Reference data (all fictional schools)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class School:
    name: str
    raw: str
    county: str
    district: str
    level: str  # elementary / middle / high
    gives_student_ids: bool = False


SCHOOLS = {
    "NHS": School("Northfield High School", "NHS", "Norfolk", "Northfield", "high"),
    "NMS": School("Northfield Middle School", "NMS", "Norfolk", "Northfield", "middle"),
    "CHHS": School("Cedar Hill High School", "CHHS", "Middlesex", "Cedar Hill", "high"),
    "LHS": School("Lakeside High School", "LHS", "Middlesex", "Lakeside", "high"),
    "HHS": School("Harborview High School", "HHS", "Suffolk", "Harborview", "high", True),
    "HA": School("Harborview Academy", "HA", "Suffolk", "Harborview", "high", True),
    "MGE": School("Maple Grove Elementary School", "MGE", "Plymouth", "Maple Grove", "elementary"),
    "RRHS": School("Riverbend Regional High School", "RRHS", "Worcester", "Riverbend", "high"),
    "EMS": School("Eastbrook Middle School", "EMS", "Bristol", "Eastbrook", "middle"),
    "SMHS": School("Salt Marsh High School", "SMHS", "Essex", "Salt Marsh", "high"),
}

GRADE_RANGE = {"elementary": (0, 5), "middle": (6, 8), "high": (9, 15)}  # 13+ => "12+"


@dataclass(frozen=True)
class Event:
    name: str
    school_year: str
    fall: int


EVENTS = {
    "UT24": Event("Unified Track 2024", "2023-24", 2023),
    "SG25": Event("Special Games 2025", "2024-25", 2024),
    "UB25": Event("Unified Basketball 2025", "2024-25", 2024),
    "BT25": Event("Bowling Tournament 2025", "2025-26", 2025),
    "SG26": Event("Special Games 2026", "2025-26", 2025),
}

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]

# Pool names are kept disjoint from scenario last names so the pool adds no
# unplanned look-alikes.
POOL_FIRST = {
    "Male": ["Adrian", "Brandon", "Colin", "Dominic", "Elijah", "Felix", "Gavin", "Hector",
             "Isaac", "Jamal", "Kai", "Leo", "Mateo", "Nolan", "Oscar", "Preston",
             "Rafael", "Simon", "Theo", "Wesley", "Xavier", "Yusuf", "Zane", "Malik"],
    "Female": ["Amara", "Bella", "Chloe", "Daniela", "Eva", "Fiona", "Gianna", "Hazel",
               "Ivy", "Jasmine", "Leah", "Mila", "Naomi", "Paige", "Rosa", "Stella",
               "Talia", "Valeria", "Willow", "Yara", "Zara", "Imani", "Lucía", "Noelle"],
    "Neutral": ["Avery", "Casey", "Quinn", "Rowan", "Sage", "Skyler"],
}
POOL_LAST = [
    "Abbott", "Barnes", "Castillo", "Dawson", "Ellis", "Foster", "Gibson", "Hayes",
    "Ibarra", "Jensen", "Keller", "Lambert", "Mendez", "Novak", "Ortega", "Pierce",
    "Quinn", "Ramsey", "Sato", "Tran", "Underwood", "Vargas", "Weber", "Xu", "Young",
    "Zamora", "Bishop", "Coleman", "Delgado", "Erickson", "Fleming", "Guzman", "Holt",
    "Iverson", "Jacobs", "Kowalski", "Lindqvist", "Marsh", "Nakamura", "Okafor", "Pham",
    "Schultz", "Thornton", "Vance", "Whitaker", "Yilmaz", "Bouchard", "Desrosiers",
    "Ferreira", "Gonçalves", "D'Amico", "Baptiste-Laurent",
]


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def make_name_key(first: str, last: str) -> str:
    s = strip_accents(f"{first} {last}").lower()
    s = re.sub(r"[^a-z0-9 ]", "", s)
    return re.sub(r"\s+", " ", s).strip()


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", strip_accents(s).lower()).strip("_")


def fmt_dob_raw(d: date, style: str) -> str:
    if style == "us_long":
        return f"{d.month}/{d.day}/{d.year}"
    if style == "us_short":
        return f"{d.month:02d}-{d.day:02d}-{d.year % 100:02d}"
    if style == "iso":
        return d.isoformat()
    return f"{MONTHS[d.month - 1]} {d.day} {d.year}"


@dataclass
class Person:
    first: str
    last: str
    gender: str
    dob: date
    school: str
    role: str = "Athlete"
    student_id: str = ""


@dataclass
class Record:
    fields: dict
    record_id: str = ""


@dataclass
class Pair:
    a: Record
    b: Record
    score: int
    reasons: str
    expected: str  # same / different
    scenario: str


ALL_RECORDS: list[Record] = []
PAIRS: list[Pair] = []
_UNSET = object()


def P(first, last, gender, ymd, school, role="Athlete", sid=""):
    return Person(first, last, gender, date(*ymd), school, role, sid)


def rec(p: Person, event_key: str, *, first=None, last=None, name_style="first_last",
        raw_name=None, dob_mode="real", dob=None, dob_style=None, school=None,
        school_mode="mapped", unmapped_raw="", gender=None, role=None,
        student_id=_UNSET, grade_override=None, extra_flags=()) -> Record:
    ev = EVENTS[event_key]
    first = first if first is not None else p.first
    last = last if last is not None else p.last
    flags: list[str] = []

    # --- name (raw as it appeared on the roster) ---
    if raw_name is None:
        if name_style == "last_first":
            raw_name = f"{last.upper()}, {first.lower()}"
        elif name_style == "upper":
            raw_name = f"{first} {last}".upper()
        elif name_style == "lower_star":
            raw_name = f"{first.lower()} {last.lower()}*"
        elif name_style == "numbered":
            raw_name = f"1. {first}  {last}"
        else:
            raw_name = f"{first} {last}"
    if "," in raw_name:
        flags.append("name_reordered")

    # --- grade (derived from the person's real birth year) ---
    grade_num = ev.fall - p.dob.year - 5
    if grade_override is not None:
        grade = grade_override
    elif grade_num > 12:
        grade = "12+"
        flags.append("grade_12plus")
    elif grade_num == 0:
        grade = "K"
    else:
        grade = str(grade_num)

    # --- DOB ---
    true_dob = dob or p.dob
    if dob_mode == "real":
        dob_iso, dob_raw, est = true_dob.isoformat(), fmt_dob_raw(
            true_dob, dob_style or rng.choice(["us_long", "us_short", "iso", "text"])), "false"
    elif dob_mode == "estimated":
        assert grade_num <= 12, "cannot estimate DOB from 12+"
        dob_iso, dob_raw, est = f"{ev.fall - grade_num - 5}-10-31", "", "true"
    else:  # missing
        dob_iso, dob_raw, est = "", "", "false"

    # --- school ---
    s = SCHOOLS[school or p.school]
    if school_mode == "mapped":
        school_name, school_raw, county = s.name, rng.choice([s.raw, s.name]), s.county
        source_file = f"{slug(s.name)}_{slug(ev.name)}.xlsx"
    elif school_mode == "from_file":
        school_name, school_raw, county = s.name, "", s.county
        flags.append("school_from_file")
        source_file = f"{slug(s.name)}_{slug(ev.name)}.xlsx"
    elif school_mode == "missing":
        school_name = school_raw = county = ""
        flags.append("school_missing")
        source_file = f"district_mixed_{slug(ev.name)}.csv"
    else:  # unmapped
        school_name, school_raw, county = "", unmapped_raw, ""
        flags.append("school_unmapped")
        source_file = f"district_mixed_{slug(ev.name)}.csv"

    sid = (p.student_id if s.gives_student_ids else "") if student_id is _UNSET else student_id
    flags.extend(extra_flags)

    r = Record({
        "first_name": first,
        "last_name": last,
        "full_name_raw": raw_name,
        "name_key": make_name_key(first, last),
        "dob": dob_iso,
        "dob_is_estimated": est,
        "dob_raw": dob_raw,
        "grade": grade,
        "gender": gender or p.gender,
        "role": role or p.role,
        "school_name": school_name,
        "school_raw": school_raw,
        "county": county,
        "student_id": sid,
        "event": ev.name,
        "school_year": ev.school_year,
        "source_file": source_file,
        "source_row": "",
        "cleaning_flags": ";".join(flags),
        "person_id": "",
    })
    ALL_RECORDS.append(r)
    return r


def pair(a, b, score, reasons, expected, scenario):
    PAIRS.append(Pair(a, b, score, reasons, expected, scenario))


# --------------------------------------------------------------------------- #
# Scenarios: HIGH (9-10)
# --------------------------------------------------------------------------- #
def high_scenarios():
    p = P("Maya", "Thompson", "Female", (2009, 5, 2), "NHS")
    pair(rec(p, "UT24"), rec(p, "SG25", name_style="last_first"), 10,
         "Same first and last name, same date of birth (2009-05-02), same school (Northfield High School)",
         "same", "H1_exact_repeat_last_first_format")

    p = P("Ethan", "Brooks", "Male", (2008, 11, 19), "CHHS")
    pair(rec(p, "SG25", name_style="upper"), rec(p, "BT25"), 10,
         "Same first and last name, same date of birth (2008-11-19), same school (Cedar Hill High School)",
         "same", "H1_exact_repeat_uppercase")

    p = P("Sofia", "Martinez", "Female", (2010, 2, 27), "RRHS", role="Unified Partner")
    pair(rec(p, "UB25"), rec(p, "SG26"), 10,
         "Same first and last name, same date of birth (2010-02-27), same school (Riverbend Regional High School), both Unified Partner",
         "same", "H1_exact_repeat_unified_partner")

    p = P("Darnell", "Washington", "Male", (2008, 7, 8), "HHS", sid="104233")
    pair(rec(p, "SG25"), rec(p, "BT25", last="Washingtn"), 10,
         "Same student ID (104233), last names 1 letter apart (Washington / Washingtn), same date of birth (2008-07-08), same school",
         "same", "H2_student_id_with_typo")

    p = P("Aaliyah", "Johnson", "Female", (2009, 9, 14), "HA", sid="118402")
    pair(rec(p, "UT24"), rec(p, "SG26", first="Aliyah", dob_mode="missing"), 9,
         "Same student ID (118402), first names 1 letter apart (Aaliyah / Aliyah), same last name, date of birth missing on one record",
         "same", "H2_student_id_dob_missing")

    # Closed chain: all three pairs present.
    p = P("Noah", "Patel", "Male", (2009, 1, 23), "SMHS")
    r1 = rec(p, "UT24")
    r2 = rec(p, "SG25", school_mode="from_file")
    r3 = rec(p, "BT25", first="Noha", name_style="lower_star")
    pair(r1, r2, 9,
         "Same first and last name, same date of birth (2009-01-23), same school (filled from the file on one record)",
         "same", "H4_chain_closed_ab")
    pair(r2, r3, 9,
         "Same last name, first names 1 letter apart (Noah / Noha), same date of birth (2009-01-23), same school",
         "same", "H4_chain_closed_bc")
    pair(r1, r3, 8,
         "Same last name, first names 1 letter apart (Noah / Noha), same date of birth (2009-01-23), same school",
         "same", "H4_chain_closed_ac")

    # Open chain: A=B and B=C exist, A-C is NOT a candidate. Export must still group all three.
    p = P("Grace", "Kim", "Female", (2008, 4, 30), "CHHS")
    r1 = rec(p, "UT24")
    r2 = rec(p, "SG25")
    r3 = rec(p, "SG26", dob_mode="estimated")
    pair(r1, r2, 9,
         "Same first and last name, same date of birth (2008-04-30), same school (Cedar Hill High School)",
         "same", "H4_chain_open_ab")
    pair(r2, r3, 7,
         "Same first and last name, same school, one date of birth is estimated from grade (2008-10-31) and its birth year matches",
         "same", "H4_chain_open_bc")

    p = P("José", "Peña", "Male", (2010, 8, 5), "HHS", sid="121570")
    pair(rec(p, "UB25"), rec(p, "BT25", first="Jose", last="Pena", student_id=""), 9,
         "Same name once accents are ignored (José Peña / Jose Pena), same date of birth (2010-08-05), same school, student ID on one record only",
         "same", "H5_accents")

    p = P("Liam", "O'Brien", "Male", (2009, 12, 11), "NHS")
    pair(rec(p, "SG25"), rec(p, "SG26", last="Obrien"), 9,
         "Same name once punctuation is ignored (O'Brien / Obrien), same date of birth (2009-12-11), same school",
         "same", "H6_apostrophe")


# --------------------------------------------------------------------------- #
# Scenarios: MEDIUM (5-8)
# --------------------------------------------------------------------------- #
def medium_scenarios():
    p = P("Michael", "Chen", "Male", (2008, 6, 17), "NHS")
    pair(rec(p, "UT24"), rec(p, "BT25", first="Mike"), 8,
         "Nickname match (Michael / Mike), same last name, same date of birth (2008-06-17), same school",
         "same", "M1_nickname")

    p = P("Katherine", "Sullivan", "Female", (2009, 3, 3), "RRHS")
    pair(rec(p, "SG25"), rec(p, "SG26", first="Kate", school_mode="missing"), 7,
         "Nickname match (Katherine / Kate), same last name, same date of birth (2009-03-03), school missing on one record",
         "same", "M2_nickname_school_missing")

    p = P("Isabella", "Rossi", "Female", (2009, 3, 7), "SMHS")
    pair(rec(p, "UB25"), rec(p, "BT25", dob=date(2009, 7, 3), dob_style="us_long"), 7,
         "Same first and last name, date of birth day and month swapped (2009-03-07 / 2009-07-03), same school",
         "same", "M3_dob_day_month_swapped")

    p = P("Owen", "Fitzgerald", "Male", (2008, 10, 22), "CHHS")
    pair(rec(p, "UT24"), rec(p, "SG25", dob=date(2009, 10, 22)), 7,
         "Same first and last name, dates of birth 1 digit apart (2008-10-22 / 2009-10-22), same school",
         "same", "M4_dob_one_digit_off")

    p = P("Ava", "Nguyen", "Female", (2011, 1, 15), "NMS")
    pair(rec(p, "UT24"), rec(p, "SG26", school="NHS"), 8,
         "Same first and last name, same date of birth (2011-01-15), feeder schools in the same district (Northfield Middle School to Northfield High School)",
         "same", "M5_feeder_school")

    p = P("Caleb", "Murphy", "Male", (2009, 6, 6), "RRHS")
    pair(rec(p, "UT24", dob_mode="estimated"), rec(p, "SG25", dob_mode="estimated"), 6,
         "Same first and last name, same school, both dates of birth are estimated from grade (2009-10-31), which is weak evidence",
         "same", "M6_both_dob_estimated")

    p = P("Harper", "Davis", "Female", (2008, 2, 9), "SMHS")
    pair(rec(p, "SG25"), rec(p, "SG26", dob_mode="estimated"), 6,
         "Same first and last name, same school, one date of birth is estimated (2008-10-31) and its birth year matches the real one (2008-02-09)",
         "same", "M7_one_dob_estimated")

    p = P("Elena", "Smith-Jones", "Female", (2009, 7, 30), "CHHS")
    pair(rec(p, "UB25"), rec(p, "SG26", last="Jones"), 6,
         "Same first name, last names partly match (Smith-Jones / Jones), same date of birth (2009-07-30), same school",
         "same", "M8_hyphenated_last_name")

    p = P("Marcus", "Bell", "Male", (2008, 1, 12), "HHS", sid="109977")
    pair(rec(p, "UT24"),
         rec(p, "BT25", first="M", raw_name="Bell, M.", student_id="", extra_flags=("name_split_guess",)), 6,
         "Same last name, first initial matches (Marcus / M), same date of birth (2008-01-12), same school, student ID on one record only",
         "same", "M9_initial_only")

    p = P("Tyler", "Grant", "Male", (2009, 10, 1), "NHS")
    pair(rec(p, "SG25"), rec(p, "BT25", school_mode="unmapped", unmapped_raw="KMA"), 6,
         "Same first and last name, same date of birth (2009-10-01), school on one record not recognized (\"KMA\")",
         "same", "M10_school_unmapped")

    p = P("Riley", "Carter", "Female", (2010, 5, 18), "RRHS")
    pair(rec(p, "UB25"), rec(p, "SG26", gender="Male"), 7,
         "Same first and last name, same date of birth (2010-05-18), same school, gender differs (Female / Male), possibly a data-entry error",
         "same", "M11_gender_mismatch")

    a = P("Aiden", "Lopez", "Male", (2010, 4, 12), "RRHS")
    b = P("Ava", "Lopez", "Female", (2010, 4, 12), "RRHS")
    pair(rec(a, "SG25"), rec(b, "SG25"), 6,
         "Same last name, same date of birth (2010-04-12), same school, different first names (Aiden / Ava), gender differs",
         "different", "M12_twins_different_names")

    a = P("Jordan", "Reyes", "Female", (2009, 11, 2), "SMHS")
    b = P("Jordyn", "Reyes", "Female", (2009, 11, 2), "SMHS")
    pair(rec(a, "UB25"), rec(b, "UB25"), 8,
         "Same last name, first names very similar (Jordan / Jordyn, 93% similar), same date of birth (2009-11-02), same school, both listed on the same roster",
         "different", "M13_twins_similar_names_same_roster")

    a = P("Michael", "Smith", "Male", (2008, 5, 5), "CHHS")
    b = P("Michael", "Smith", "Male", (2009, 9, 9), "LHS")
    pair(rec(a, "SG25"), rec(b, "BT25", dob_mode="missing"), 5,
         "Same first and last name, date of birth missing on one record, different schools in the same county (Middlesex)",
         "different", "M14_common_name")

    a = P("Andre", "Morales", "Male", (2008, 2, 14), "HHS", sid="130051")
    b = P("Andre", "Morales", "Male", (2008, 2, 24), "HA", sid="131877")
    pair(rec(a, "UT24"), rec(b, "SG26"), 5,
         "Same first and last name, dates of birth 1 digit apart (2008-02-14 / 2008-02-24), same district, different student IDs (130051 / 131877), which is strong evidence of different people",
         "different", "M15_different_student_ids")

    a = P("Chris", "Lee", "Male", (2007, 9, 9), "NHS")
    b = P("Chris", "Lee", "Male", (2011, 6, 21), "NHS")
    pair(rec(a, "UT24"), rec(b, "SG26"), 5,
         "Same first and last name, same school, dates of birth 4 years apart (2007-09-09 / 2011-06-21)",
         "different", "M16_same_name_dob_far_apart")

    p = P("Zoe", "Bennett", "Female", (2009, 8, 25), "RRHS")
    pair(rec(p, "SG25"), rec(p, "BT25", role="Unified Partner"), 7,
         "Same first and last name, same date of birth (2009-08-25), same school, role differs (Athlete / Unified Partner)",
         "same", "M17_role_mismatch_ask_mia")

    p = P("Hannah", "Wright", "Female", (2008, 12, 1), "CHHS")
    pair(rec(p, "UT24", dob_mode="missing"), rec(p, "SG25", dob_mode="missing"), 6,
         "Same first and last name, same school, date of birth missing on both records",
         "same", "M18_dob_missing_both")


# --------------------------------------------------------------------------- #
# Scenarios: LOW (1-4)
# --------------------------------------------------------------------------- #
def low_scenarios():
    a = P("Olivia", "Walsh", "Female", (2009, 1, 5), "NHS")
    b = P("Nora", "Walsh", "Female", (2012, 3, 14), "EMS")
    pair(rec(a, "SG25"), rec(b, "SG26"), 2,
         "Same last name, different first names (Olivia / Nora), dates of birth 3 years apart, different counties (Norfolk / Bristol)",
         "different", "L1_same_last_name_only")

    a = P("Ben", "Garcia", "Male", (2008, 3, 21), "CHHS")
    b = P("Lucas", "Garcia", "Male", (2010, 10, 10), "HHS", sid="140212")
    pair(rec(a, "UT24"), rec(b, "SG26"), 2,
         "Same last name, different first names (Ben / Lucas), dates of birth 2 years apart, different counties (Middlesex / Suffolk)",
         "different", "L1_same_last_name_only")

    a = P("Emma", "Hughes", "Female", (2009, 4, 17), "RRHS")
    b = P("Evan", "Hughes", "Male", (2007, 11, 30), "LHS")
    pair(rec(a, "SG25"), rec(b, "UT24"), 2,
         "Same last name, first names similar (Emma / Evan), different dates of birth, gender differs, different counties (Worcester / Middlesex)",
         "different", "L1_same_last_name_only")

    a = P("Sam", "Ortiz", "Male", (2008, 4, 4), "RRHS")
    b = P("Sara", "Ochoa", "Female", (2010, 9, 19), "RRHS")
    pair(rec(a, "SG25"), rec(b, "SG26"), 3,
         "Same school, same first initial, different last names (Ortiz / Ochoa), different dates of birth",
         "different", "L2_same_school_first_initial")

    a = P("Daniel", "Price", "Male", (2009, 2, 2), "NHS")
    b = P("Dylan", "Park", "Male", (2008, 7, 7), "NHS")
    pair(rec(a, "UT24"), rec(b, "BT25"), 3,
         "Same school, same first initial, different last names (Price / Park), different dates of birth",
         "different", "L2_same_school_first_initial")

    a = P("Ella", "Fisher", "Female", (2010, 3, 1), "NHS")
    b = P("Ella", "Fischer", "Female", (2010, 12, 20), "SMHS")
    pair(rec(a, "SG26"), rec(b, "UB25"), 4,
         "Same first name, last names sound alike (Fisher / Fischer), same birth year but different dates of birth (2010-03-01 / 2010-12-20), different counties",
         "different", "L3_sound_alike_same_birth_year")

    a = P("Ryan", "Moore", "Male", (2008, 5, 29), "CHHS")
    b = P("Ryan", "Moreno", "Male", (2009, 8, 13), "RRHS")
    pair(rec(a, "SG25"), rec(b, "BT25"), 3,
         "Same first name, last names share the first 3 letters (Moore / Moreno), different dates of birth, different counties",
         "different", "L3_shared_prefix")

    # A real duplicate that scores low: student moved and last name changed.
    p = P("Brianna", "Scott", "Female", (2008, 8, 8), "SMHS")
    pair(rec(p, "UT24"), rec(p, "BT25", last="Hall", school="LHS"), 4,
         "Same first name, same date of birth (2008-08-08), different last names (Scott / Hall), different counties (Essex / Middlesex)",
         "same", "L4_hidden_true_duplicate")

    a = P("Jacob", "Sanders", "Male", (2008, 6, 1), "HHS", sid="150334")
    b = P("Jada", "Sandoval", "Female", (2015, 2, 11), "MGE")
    pair(rec(a, "SG25"), rec(b, "SG25"), 1,
         "Last names share the first 3 letters only (Sanders / Sandoval), different first names, dates of birth 7 years apart, different counties",
         "different", "L5_prefix_only")

    a = P("Lily", "Medina", "Female", (2011, 4, 4), "EMS")
    b = P("Victor", "Medford", "Male", (2007, 1, 26), "CHHS")
    pair(rec(a, "UB25"), rec(b, "UT24"), 1,
         "Last names share the first 3 letters only (Medina / Medford), different first names, different dates of birth, different counties",
         "different", "L5_prefix_only")

    a = P("Nathan", "Cole", "Male", (2011, 9, 3), "EMS")
    b = P("Nathan", "Cole", "Male", (2008, 3, 16), "RRHS")
    pair(rec(a, "SG25", dob_mode="missing"), rec(b, "BT25"), 4,
         "Same first and last name, date of birth missing on one record, different counties (Bristol / Worcester)",
         "different", "L6_same_name_different_county")


# --------------------------------------------------------------------------- #
# Background pool: singletons with no candidate pairs
# --------------------------------------------------------------------------- #
def pool(n=90):
    used = set()
    schools = list(SCHOOLS)
    events = list(EVENTS)
    next_sid = 160000
    for i in range(n):
        gender = rng.choices(["Male", "Female", "Other", "Unknown"], [55, 40, 2, 3])[0]
        names = POOL_FIRST["Neutral"] if gender in ("Other", "Unknown") else POOL_FIRST[gender]
        while True:
            first, last = rng.choice(names), rng.choice(POOL_LAST)
            if (first, last) not in used:
                used.add((first, last))
                break
        school_key = rng.choice(schools)
        s = SCHOOLS[school_key]
        event_key = rng.choice(events)
        ev = EVENTS[event_key]
        lo, hi = GRADE_RANGE[s.level]
        grade = rng.choice(list(range(lo, min(hi, 12) + 1)) * 3 + list(range(13, hi + 1)))
        by = ev.fall - 5 - grade
        role = rng.choices(["Athlete", "Unified Partner", "Unknown"], [80, 16, 4])[0]
        sid = ""
        if s.gives_student_ids:
            next_sid += rng.randint(7, 400)
            sid = str(next_sid)
        p = Person(first, last, gender, date(by, rng.randint(1, 12), rng.randint(1, 28)),
                   school_key, role, sid)

        kw: dict = {
            "name_style": rng.choices(
                ["first_last", "last_first", "upper", "lower_star", "numbered"], [55, 20, 10, 8, 7])[0],
        }
        dob_mode = rng.choices(["real", "estimated", "missing"], [80, 12, 8])[0]
        if dob_mode == "estimated" and grade > 12:
            dob_mode = "real"
        kw["dob_mode"] = dob_mode
        school_mode = rng.choices(["mapped", "from_file", "missing", "unmapped"], [85, 7, 5, 3])[0]
        kw["school_mode"] = school_mode
        if school_mode == "unmapped":
            kw["unmapped_raw"] = rng.choice(["WVS", "RHA", "St. Marks"])

        # A few deliberate oddities for flag coverage.
        if i == 0:
            p.dob = date(1989, 6, 15)
            kw.update(dob_mode="real", grade_override="12+",
                      extra_flags=("grade_12plus", "dob_implausible"))
        elif i in (1, 2):
            p.role = "Unified Partner"
            kw["extra_flags"] = ("role_ambiguous",)
        rec(p, event_key, **kw)


# --------------------------------------------------------------------------- #
# Writers
# --------------------------------------------------------------------------- #
def write_csv(path: Path, columns: list[str], rows: list[dict]):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def ordered(p: Pair) -> tuple[str, str]:
    return tuple(sorted((p.a.record_id, p.b.record_id)))  # type: ignore[return-value]


def main():
    high_scenarios()
    medium_scenarios()
    low_scenarios()
    pool()

    # Shuffle so duplicates aren't adjacent, then assign IDs and per-file row numbers.
    rng.shuffle(ALL_RECORDS)
    row_counter: dict[str, int] = {}
    for i, r in enumerate(ALL_RECORDS, start=1):
        r.record_id = f"rec_{i:06d}"
        r.fields["record_id"] = r.record_id
        f = r.fields["source_file"]
        row_counter[f] = row_counter.get(f, 1) + 1  # row 1 is the header
        r.fields["source_row"] = str(row_counter[f])

    write_csv(OUT / "participants_clean.csv", PARTICIPANT_COLUMNS, [r.fields for r in ALL_RECORDS])

    pairs = PAIRS[:]
    rng.shuffle(pairs)  # dedup output order is not guaranteed; the app must sort
    match_rows, key_rows = [], []
    for p in pairs:
        a, b = ordered(p)
        match_rows.append({"record_a": a, "record_b": b, "score": p.score, "reasons": p.reasons})
        key_rows.append({"record_a": a, "record_b": b, "score": p.score,
                         "expected_decision": p.expected, "scenario": p.scenario})
    write_csv(OUT / "match_candidates.csv", MATCH_COLUMNS, match_rows)
    write_csv(OUT / "answer_key.csv",
              ["record_a", "record_b", "score", "expected_decision", "scenario"], key_rows)

    # Expected person groups (union-find over expected "same" pairs).
    parent: dict[str, str] = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for p in PAIRS:
        if p.expected == "same":
            ra, rb = find(p.a.record_id), find(p.b.record_id)
            if ra != rb:
                parent[max(ra, rb)] = min(ra, rb)
    groups: dict[str, list[str]] = {}
    for x in list(parent):
        groups.setdefault(find(x), []).append(x)
    group_rows = []
    for n, root in enumerate(sorted(groups), start=1):
        for rid in sorted(groups[root]):
            group_rows.append({"expected_group": f"grp_{n:03d}", "record_id": rid})
    write_csv(OUT / "expected_person_groups.csv", ["expected_group", "record_id"], group_rows)

    # Example audit log exercising same / different / undo.
    by_scn = {p.scenario: ordered(p) for p in PAIRS}
    log = [
        ("H1_exact_repeat_last_first_format", "same", "mia.test@example.org", "2025-11-24T14:02:11Z"),
        ("M12_twins_different_names", "different", "mia.test@example.org", "2025-11-24T14:03:40Z"),
        ("M1_nickname", "same", "kevin.test@example.org", "2025-11-24T14:05:02Z"),
        ("M1_nickname", "undo", "kevin.test@example.org", "2025-11-24T14:05:30Z"),
        ("M3_dob_day_month_swapped", "different", "mia.test@example.org", "2025-11-24T14:07:15Z"),
        ("M3_dob_day_month_swapped", "undo", "mia.test@example.org", "2025-11-24T14:07:21Z"),
        ("M3_dob_day_month_swapped", "same", "mia.test@example.org", "2025-11-24T14:07:33Z"),
        ("H4_chain_open_ab", "same", "kevin.test@example.org", "2025-11-24T14:10:48Z"),
    ]
    write_csv(OUT / "decisions_example.csv", DECISION_COLUMNS, [
        {"record_a": by_scn[s][0], "record_b": by_scn[s][1], "decision": d,
         "reviewed_by": u, "reviewed_at": t} for s, d, u, t in log])

    write_invalid([r.fields for r in ALL_RECORDS], match_rows)

    print(f"participants: {len(ALL_RECORDS)}  pairs: {len(PAIRS)}  "
          f"groups: {len(groups)}  ->  {OUT}")

    # These run after everything above is written, each with its own random stream, so
    # the first set's files stay byte-for-byte the same.
    run1 = list(ALL_RECORDS)
    make_run2()
    make_collision(run1)


def expected_group_rows(pairs: list[Pair]) -> list[dict]:
    """Union-find over expected "same" pairs -> rows of (expected_group, record_id)."""
    parent: dict[str, str] = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for p in pairs:
        if p.expected == "same":
            ra, rb = find(p.a.record_id), find(p.b.record_id)
            if ra != rb:
                parent[max(ra, rb)] = min(ra, rb)
    groups: dict[str, list[str]] = {}
    for x in list(parent):
        groups.setdefault(find(x), []).append(x)
    return [
        {"expected_group": f"grp_{n:03d}", "record_id": rid}
        for n, root in enumerate(sorted(groups), start=1)
        for rid in sorted(groups[root])
    ]


# --------------------------------------------------------------------------- #
# Second set: the pipeline's next run (run2/)
# --------------------------------------------------------------------------- #
RUN2_POOL_FIRST = {
    "Male": ["Aldo", "Bruno", "Cyrus", "Desmond", "Emeka", "Fabian", "Gideon", "Hugo",
             "Idris", "Jonah", "Kenji", "Luca", "Milo", "Nikhil", "Otis", "Pablo"],
    "Female": ["Adaeze", "Beatriz", "Celeste", "Dara", "Elif", "Freya", "Greta", "Hana",
               "Ines", "June", "Kiara", "Lena", "Marisol", "Nadia", "Odette", "Priya"],
}
RUN2_POOL_LAST = [
    "Albright", "Benoit", "Carvalho", "Dorsey", "Eklund", "Fontaine", "Galloway", "Hartmann",
    "Igwe", "Jovanovic", "Kaplan", "Lindgren", "Molina", "Nwosu", "Oyelaran", "Petrov",
    "Rinaldi", "Sorensen", "Tanaka", "Varga", "Wolfe", "Zielinski",
]


def make_run2():
    """
    The same pipeline run again a year later. Record IDs of existing records are
    unchanged (as the contract should require), so decisions carry over. Compared
    with the first set:
      * 2 new rosters for 2026-27 add records, some of them returning students
      * 5 records are gone (Ava Lopez, so the M12 pair disappears, plus 4 pool records)
      * dedup was retuned: two existing pairs have new scores
      * 11 new pairs, including a 4th record for Grace Kim (her group grows)
    """
    out = OUT / "run2"
    rng2 = random.Random(SEED + 1)
    EVENTS["SG27"] = Event("Special Games 2027", "2026-27", 2026)
    EVENTS["UB27"] = Event("Unified Basketball 2027", "2026-27", 2026)

    run1 = list(ALL_RECORDS)
    start = len(ALL_RECORDS)

    def find(first, last, event=None):
        hits = [r for r in run1
                if r.fields["first_name"] == first and r.fields["last_name"] == last
                and (event is None or r.fields["event"] == event)]
        assert len(hits) == 1, (first, last, event, len(hits))
        return hits[0]

    new_pairs: list[Pair] = []

    def add(a, b, score, reasons, expected, scenario):
        new_pairs.append(Pair(a, b, score, reasons, expected, scenario))

    # Returning students (new record matches an old one).
    p = P("Grace", "Kim", "Female", (2008, 4, 30), "CHHS")
    add(rec(p, "SG27"), find("Grace", "Kim", "Unified Track 2024"), 9,
        "Same first and last name, same date of birth (2008-04-30), same school (Cedar Hill High School)",
        "same", "R2_chain_grows_to_four")

    p = P("Maya", "Thompson", "Female", (2009, 5, 2), "NHS")
    add(rec(p, "SG27", name_style="last_first"), find("Maya", "Thompson", "Unified Track 2024"), 10,
        "Same first and last name, same date of birth (2009-05-02), same school (Northfield High School)",
        "same", "R2_returning_student")

    p = P("Ava", "Nguyen", "Female", (2011, 1, 15), "NHS")
    add(rec(p, "UB27"), find("Ava", "Nguyen", "Special Games 2026"), 10,
        "Same first and last name, same date of birth (2011-01-15), same school (Northfield High School)",
        "same", "R2_returning_student")

    p = P("Noah", "Patel", "Male", (2009, 1, 23), "SMHS")
    add(rec(p, "SG27", last="Patle"), find("Noah", "Patel", "Unified Track 2024"), 9,
        "Same first name, last names 1 letter swap apart (Patel / Patle), same date of birth (2009-01-23), same school",
        "same", "R2_returning_student_typo")

    p = P("Sofia", "Martinez", "Female", (2010, 2, 27), "RRHS", role="Unified Partner")
    add(rec(p, "UB27"), find("Sofia", "Martinez", "Special Games 2026"), 10,
        "Same first and last name, same date of birth (2010-02-27), same school, both Unified Partner",
        "same", "R2_returning_student")

    p = P("Hannah", "Wright", "Female", (2008, 12, 1), "CHHS")
    add(rec(p, "SG27"), find("Hannah", "Wright", "Special Games 2025"), 6,
        "Same first and last name, same school, date of birth missing on the older record",
        "same", "R2_dob_now_known")

    p = P("Tyler", "Grant", "Male", (2009, 10, 1), "NHS")
    add(rec(p, "SG27", school="RRHS"), find("Tyler", "Grant", "Special Games 2025"), 6,
        "Same first and last name, same date of birth (2009-10-01), different counties (Norfolk / Worcester)",
        "same", "R2_moved_schools")

    p = P("Michael", "Smith", "Male", (2010, 10, 10), "NHS")
    add(rec(p, "SG27"), find("Michael", "Smith", "Special Games 2025"), 4,
        "Same first and last name, dates of birth 2 years apart (2008-05-05 / 2010-10-10), different counties",
        "different", "R2_common_name_third")

    p = P("Ella", "Fishman", "Female", (2010, 3, 1), "LHS")
    add(rec(p, "UB27"), find("Ella", "Fisher"), 5,
        "Same first name, same date of birth (2010-03-01), last names similar (Fisher / Fishman), different counties (Norfolk / Middlesex)",
        "different", "R2_lookalike_same_dob")

    # New students who are duplicated within the new rosters.
    p = P("Leila", "Haddad", "Female", (2010, 7, 19), "LHS")
    add(rec(p, "SG27"), rec(p, "UB27", school_mode="from_file"), 9,
        "Same first and last name, same date of birth (2010-07-19), same school (filled from the file on one record)",
        "same", "R2_new_duplicate")

    a = P("Kofi", "Mensah", "Male", (2011, 3, 9), "LHS")
    b = P("Kwame", "Mensah", "Male", (2011, 3, 9), "LHS")
    add(rec(a, "UB27"), rec(b, "UB27"), 6,
        "Same last name, same date of birth (2011-03-09), same school, same roster, different first names (Kofi / Kwame)",
        "different", "R2_new_twins")

    # New singletons.
    used = set()
    schools = list(SCHOOLS)
    for _ in range(20):
        gender = rng2.choice(["Male", "Female"])
        while True:
            first, last = rng2.choice(RUN2_POOL_FIRST[gender]), rng2.choice(RUN2_POOL_LAST)
            if (first, last) not in used:
                used.add((first, last))
                break
        s = SCHOOLS[rng2.choice(schools)]
        event_key = rng2.choice(["SG27", "UB27"])
        lo, hi = GRADE_RANGE[s.level]
        grade = rng2.randint(lo, min(hi, 12))
        by = EVENTS[event_key].fall - 5 - grade
        sid = str(rng2.randint(170000, 179999)) if s.gives_student_ids else ""
        person = Person(first, last, gender, date(by, rng2.randint(1, 12), rng2.randint(1, 28)),
                        s.raw, rng2.choices(["Athlete", "Unified Partner"], [82, 18])[0], sid)
        rec(person, event_key, name_style=rng2.choice(["first_last", "last_first", "upper"]))

    new_records = ALL_RECORDS[start:]
    rng2.shuffle(new_records)
    row_counter: dict[str, int] = {}
    for i, r in enumerate(new_records, start=len(run1) + 1):
        r.record_id = f"rec_{i:06d}"
        r.fields["record_id"] = r.record_id
        f = r.fields["source_file"]
        row_counter[f] = row_counter.get(f, 1) + 1
        r.fields["source_row"] = str(row_counter[f])

    # Records missing from this run.
    paired = {r.record_id for p in PAIRS for r in (p.a, p.b)}
    pool_ids = sorted(r.record_id for r in run1 if r.record_id not in paired)
    removed = {find("Ava", "Lopez").record_id, *rng2.sample(pool_ids, 4)}

    rescored = {"M1_nickname": 9, "M16_same_name_dob_far_apart": 4}
    pairs: list[Pair] = []
    for p in PAIRS:
        if p.a.record_id in removed or p.b.record_id in removed:
            continue
        pairs.append(Pair(p.a, p.b, rescored.get(p.scenario, p.score), p.reasons, p.expected, p.scenario))
    pairs += new_pairs

    records = sorted((r for r in run1 + new_records if r.record_id not in removed),
                     key=lambda r: r.record_id)
    write_csv(out / "participants_clean.csv", PARTICIPANT_COLUMNS, [r.fields for r in records])

    shuffled = pairs[:]
    rng2.shuffle(shuffled)
    write_csv(out / "match_candidates.csv", MATCH_COLUMNS, [
        {"record_a": a, "record_b": b, "score": p.score, "reasons": p.reasons}
        for p in shuffled for a, b in [ordered(p)]])
    write_csv(out / "answer_key.csv",
              ["record_a", "record_b", "score", "expected_decision", "scenario"], [
                  {"record_a": a, "record_b": b, "score": p.score,
                   "expected_decision": p.expected, "scenario": p.scenario}
                  for p in shuffled for a, b in [ordered(p)]])
    group_rows = expected_group_rows(pairs)
    write_csv(out / "expected_person_groups.csv", ["expected_group", "record_id"], group_rows)
    write_csv(out / "removed_records.csv", ["record_id"],
              [{"record_id": rid} for rid in sorted(removed)])

    print(f"run2 participants: {len(records)}  pairs: {len(pairs)}  "
          f"groups: {len({g['expected_group'] for g in group_rows})}  removed: {len(removed)}  ->  {out}")


# --------------------------------------------------------------------------- #
# Third set: record IDs reused for different students (collision/)
# --------------------------------------------------------------------------- #
def make_collision(run1: list[Record]):
    """
    The same 168 students and 41 pairs as the first set, but every record ID now belongs
    to a different student, as if the importer numbered rows from rec_000001 on every
    run. Old decisions (e.g. decisions_example.csv) point at IDs that exist here but
    mean other people, so the app must ignore them.
    """
    out = OUT / "collision"
    rng3 = random.Random(SEED + 2)

    ids = [r.record_id for r in run1]
    shuffled = ids[:]
    # Shuffle until no record keeps its own ID, so every old decision is about different people.
    while any(a == b for a, b in zip(ids, shuffled)):
        rng3.shuffle(shuffled)
    new_id = dict(zip(ids, shuffled))

    moved: dict[str, Record] = {}
    for r in run1:
        fields = dict(r.fields)
        fields["record_id"] = new_id[r.record_id]
        moved[r.record_id] = Record(fields, new_id[r.record_id])

    pairs = [Pair(moved[p.a.record_id], moved[p.b.record_id], p.score, p.reasons, p.expected, p.scenario)
             for p in PAIRS]

    # Make sure no remapped pair lands exactly on an old pair (that would be a second,
    # separate problem and would make the test ambiguous).
    old_pairs = {ordered(p) for p in PAIRS}
    assert not any(ordered(p) in old_pairs for p in pairs), "remapped pair collides with an old pair"

    records = sorted(moved.values(), key=lambda r: r.record_id)
    write_csv(out / "participants_clean.csv", PARTICIPANT_COLUMNS, [r.fields for r in records])
    order = pairs[:]
    rng3.shuffle(order)
    write_csv(out / "match_candidates.csv", MATCH_COLUMNS, [
        {"record_a": a, "record_b": b, "score": p.score, "reasons": p.reasons}
        for p in order for a, b in [ordered(p)]])
    write_csv(out / "answer_key.csv",
              ["record_a", "record_b", "score", "expected_decision", "scenario"], [
                  {"record_a": a, "record_b": b, "score": p.score,
                   "expected_decision": p.expected, "scenario": p.scenario}
                  for p in order for a, b in [ordered(p)]])
    write_csv(out / "expected_person_groups.csv", ["expected_group", "record_id"], expected_group_rows(pairs))

    print(f"collision participants: {len(records)}  pairs: {len(pairs)}  ->  {out}")


def write_invalid(participants: list[dict], matches: list[dict]):
    inv = OUT / "invalid"
    head = [dict(r) for r in participants[:12]]
    head_ids = {r["record_id"] for r in head}
    m_head = [dict(m) for m in matches if m["record_a"] in head_ids and m["record_b"] in head_ids]
    if not m_head:  # keep the files meaningful even if no pair falls in the first rows
        m_head = [{"record_a": head[0]["record_id"], "record_b": head[1]["record_id"],
                   "score": 5, "reasons": "Same school"}]

    cols = [c for c in PARTICIPANT_COLUMNS if c != "name_key"]
    write_csv(inv / "participants_missing_column.csv", cols,
              [{k: r[k] for k in cols} for r in head])

    bad = [dict(r) for r in head]
    bad[0]["role"] = "Athlet"
    bad[1]["dob"] = "03/14/2008"
    bad[2]["dob_is_estimated"] = "yes"
    bad[3]["gender"] = "M"
    write_csv(inv / "participants_bad_values.csv", PARTICIPANT_COLUMNS, bad)

    dup = [dict(r) for r in head]
    dup[-1]["record_id"] = dup[0]["record_id"]
    write_csv(inv / "participants_duplicate_record_id.csv", PARTICIPANT_COLUMNS, dup)

    a, b = head[0]["record_id"], head[1]["record_id"]
    write_csv(inv / "match_candidates_bad_score.csv", MATCH_COLUMNS, [
        {"record_a": a, "record_b": b, "score": "11", "reasons": "Score above 10"},
        {"record_a": a, "record_b": head[2]["record_id"], "score": "7.5", "reasons": "Score not a whole number"},
        {"record_a": a, "record_b": head[3]["record_id"], "score": "0", "reasons": "Score below 1"},
        {"record_a": a, "record_b": head[4]["record_id"], "score": "", "reasons": "Score missing"},
    ])
    write_csv(inv / "match_candidates_unknown_record.csv", MATCH_COLUMNS, [
        {"record_a": a, "record_b": "rec_999999", "score": "6", "reasons": "record_b is not in participants"},
    ])
    write_csv(inv / "match_candidates_self_pair.csv", MATCH_COLUMNS, [
        {"record_a": a, "record_b": a, "score": "10", "reasons": "A record paired with itself"},
    ])


if __name__ == "__main__":
    main()
