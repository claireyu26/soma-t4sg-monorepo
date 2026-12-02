"""Make the FAKE dedup test data: participants_clean.csv + answer_key.csv.

Every person here is made up. The script is seeded, so running it again gives
exactly the same files:

    python samples/synthetic/dedup/generate_sample.py

participants_clean.csv follows the shared contract and is what dedup reads.
answer_key.csv says which records are really the same person (true_person_id).
It is ONLY for checking dedup's results (python -m dedup.evaluate); dedup never reads it.
"""

from __future__ import annotations

import csv
import random
import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = 42
FALL_YEARS = [2023, 2024, 2025]  # school years 2023-24, 2024-25, 2025-26

CONTRACT_COLUMNS = [
    "record_id", "first_name", "last_name", "full_name_raw", "name_key",
    "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
    "school_name", "school_raw", "county", "student_id", "event",
    "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
]

# Fictional districts: (elementary, middle, high) as (official name, abbreviation).
DISTRICTS = {
    "Riverbend": ("Worcester", [("Maple Hill Elementary School", "MHE"),
                                ("Riverbend Middle School", "RMS"),
                                ("Riverbend Regional High School", "RRHS")]),
    "Harborview": ("Suffolk", [("Harborview Elementary School", "HES"),
                               ("Harborview Middle School", "HMS"),
                               ("Harborview High School", "HHS")]),
    "Cedar Falls": ("Norfolk", [("Pine Street Elementary School", "PSE"),
                                ("Cedar Falls Middle School", "CFMS"),
                                ("Cedar Falls High School", "CFHS")]),
    "Granite Ridge": ("Middlesex", [("Granite Ridge Elementary School", "GRE"),
                                    ("Granite Ridge Middle School", "GRMS"),
                                    ("Granite Ridge High School", "GRHS")]),
    "Lakeshore": ("Bristol", [("Lakeshore Elementary School", "LES"),
                              ("Old Mill Middle School", "OMMS"),
                              ("Lakeshore High School", "LHS")]),
}
ID_DISTRICTS = {"Harborview"}  # only this district gives student IDs (like Boston)
EVENTS = ["Special Games", "Unified Track", "Unified Basketball", "Bowling", "Unified Soccer"]

MALE = ["Michael", "James", "William", "Daniel", "Matthew", "Joseph", "Anthony", "Andrew",
        "Joshua", "Christopher", "Nicholas", "Benjamin", "Samuel", "Alexander", "Thomas",
        "Jacob", "Ethan", "Liam", "Noah", "Mason", "Lucas", "Owen", "Caleb", "Isaac", "Jordan",
        "Elijah", "Gavin", "Tyler", "Evan", "Aiden", "Carlos", "Mateo", "Diego", "Malik",
        "Xavier", "Darius", "Kevin", "Brian", "Ryan", "Connor"]
FEMALE = ["Elizabeth", "Katherine", "Jennifer", "Jessica", "Samantha", "Madison", "Olivia",
          "Isabella", "Victoria", "Rebecca", "Emily", "Abigail", "Sophia", "Ava", "Mia",
          "Chloe", "Grace", "Lily", "Hannah", "Natalie", "Zoe", "Leah", "Aaliyah", "Maya",
          "Sofia", "Camila", "Valentina", "Priya", "Nora", "Ella", "Amara", "Jasmine",
          "Gabriella", "Margaret", "Nicole", "Stephanie", "Alexandra", "Kayla", "Riley", "Brooke"]
LAST = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis",
        "Rodriguez", "Martinez", "Hernandez", "Lopez", "Gonzalez", "Wilson", "Anderson",
        "Thomas", "Taylor", "Moore", "Jackson", "Martin", "Lee", "Perez", "Thompson", "White",
        "Harris", "Sanchez", "Clark", "Ramirez", "Lewis", "Robinson", "Walker", "Young",
        "Allen", "King", "Wright", "Scott", "Torres", "Nguyen", "Hill", "Flores", "Green",
        "Adams", "Nelson", "Baker", "Hall", "Rivera", "Campbell", "Mitchell", "Carter",
        "Roberts", "O'Brien", "McCarthy", "Sullivan", "Murphy", "Kelly", "Fitzgerald",
        "Doherty", "Pereira", "Silva", "Medeiros", "Costa", "Nascimento", "Tran", "Pham",
        "Patel", "Shah", "Okafor", "Mensah", "Kowalski", "Novak", "Rossi", "Russo",
        "Delgado", "Castillo", "Morales", "Ortiz", "Gutierrez", "Chavez", "Ramos", "Reyes"]
NICKNAMES = {
    "Michael": ["Mike"], "James": ["Jim", "Jimmy"], "William": ["Will", "Bill", "Liam"],
    "Daniel": ["Dan", "Danny"], "Matthew": ["Matt"], "Joseph": ["Joe", "Joey"],
    "Anthony": ["Tony"], "Andrew": ["Andy", "Drew"], "Joshua": ["Josh"],
    "Christopher": ["Chris"], "Nicholas": ["Nick"], "Benjamin": ["Ben"], "Samuel": ["Sam"],
    "Alexander": ["Alex"], "Thomas": ["Tom", "Tommy"], "Jacob": ["Jake"],
    "Elizabeth": ["Liz", "Beth", "Lizzie"], "Katherine": ["Kate", "Katie"],
    "Jennifer": ["Jen", "Jenny"], "Jessica": ["Jess"], "Samantha": ["Sam"],
    "Madison": ["Maddie"], "Isabella": ["Bella", "Izzy"], "Victoria": ["Tori", "Vicky"],
    "Rebecca": ["Becca", "Becky"], "Gabriella": ["Gabby"], "Margaret": ["Maggie", "Meg"],
    "Nicole": ["Nikki"], "Stephanie": ["Steph"], "Alexandra": ["Alex", "Lexi"],
}
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]


@dataclass
class Person:
    pid: str
    first: str
    last: str
    gender: str
    dob: date
    role: str
    district: str
    student_id: str = ""
    scenario: str = "original"   # look-alike label for this person, if any


@dataclass
class Rec:
    person: Person
    fall: int
    event: str
    scenario: str
    first: str = ""
    last: str = ""
    dob_mode: str = "real"           # real / estimated / missing
    dob: date | None = None          # the DOB written on the roster (may contain an error)
    school_missing: bool = False
    gender: str = ""
    role: str = ""
    student_id: str = ""
    name_raw_style: str = ""
    flags: list[str] = field(default_factory=list)


# ---------------------------------------------------------------- helpers

def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z ]+", "", s.replace("-", " "))
    return re.sub(r"\s+", " ", s).strip()


def grade_for(dob: date, fall: int) -> int:
    """Grade in the fall of `fall` (K = 0). Sept-Dec birthdays start a year later."""
    return fall - dob.year - 5 - (1 if dob.month >= 9 else 0)


def grade_text(g: int) -> str:
    if g <= 0:
        return "K"
    return "12+" if g > 12 else str(g)


def school_for(district: str, g: int) -> tuple[str, str, str]:
    county, schools = DISTRICTS[district]
    level = 0 if g <= 5 else (1 if g <= 8 else 2)
    name, abbr = schools[level]
    return name, abbr, county


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def typo(rng: random.Random, name: str) -> str:
    """One edit: swap two neighbouring letters, drop a letter, or change one."""
    letters = list(name)
    inner = [i for i in range(1, len(letters) - 1) if letters[i].isalpha() and letters[i + 1].isalpha()]
    if not inner:
        return name + "e"
    i = rng.choice(inner)
    kind = rng.choice(["swap", "drop", "change"])
    if kind == "swap" and letters[i] != letters[i + 1]:
        letters[i], letters[i + 1] = letters[i + 1], letters[i]
    elif kind == "drop":
        del letters[i]
    else:
        vowels = "aeiou"
        cur = letters[i].lower()
        pool = [c for c in (vowels if cur in vowels else "bcdfghklmnprstvz") if c != cur]
        letters[i] = rng.choice(pool)
    return "".join(letters)


def dob_one_digit(rng: random.Random, d: date) -> date:
    """Change a single digit of the day (or the last digit of the year)."""
    for _ in range(20):
        if rng.random() < 0.75:
            tens, ones = divmod(d.day, 10)
            day = tens * 10 + rng.choice([x for x in range(10) if x != ones])
            try:
                cand = d.replace(day=day)
            except ValueError:
                continue
        else:
            cand = d.replace(year=d.year + rng.choice([-1, 1]))
        if cand != d and sum(a != b for a, b in zip(cand.isoformat(), d.isoformat())) == 1:
            return cand
    return d.replace(day=d.day + 1 if d.day < 28 else d.day - 1)


def fmt_dob_raw(rng: random.Random, d: date) -> str:
    style = rng.choice(["us", "us", "us2", "iso", "long"])
    if style == "us":
        return f"{d.month}/{d.day}/{d.year}"
    if style == "us2":
        return f"{d.month:02d}-{d.day:02d}-{d.year % 100:02d}"
    if style == "iso":
        return d.isoformat()
    return f"{MONTHS[d.month - 1]} {d.day} {d.year}"


def fmt_name_raw(rng: random.Random, first: str, last: str) -> tuple[str, bool]:
    style = rng.choice(["first_last", "first_last", "last_comma", "upper_last_comma", "lower"])
    if style == "first_last":
        return f"{first} {last}", False
    if style == "last_comma":
        return f"{last}, {first}", True
    if style == "upper_last_comma":
        return f"{last.upper()}, {first.lower()}", True
    return f"{first.lower()} {last.lower()}", False


# ---------------------------------------------------------------- people

class Gen:
    def __init__(self, seed: int = SEED):
        self.rng = random.Random(seed)
        self.n_people = 0
        self.used_ids: set[str] = set()

    def new_pid(self) -> str:
        self.n_people += 1
        return f"tp_{self.n_people:04d}"

    def new_student_id(self) -> str:
        while True:
            sid = str(self.rng.randint(100000, 999999))
            if sid not in self.used_ids:
                self.used_ids.add(sid)
                return sid

    def random_dob(self, min_age: int = 8, max_age: int = 20, ref: int = 2026) -> date:
        # age on Sept 1, 2026: 8-20, so everyone is 5+ in the 2023-24 rosters and under 22 today
        age = self.rng.randint(min_age, max_age)
        start = date(ref - age - 1, 9, 2)
        return start + timedelta(days=self.rng.randint(0, 364))

    def person(self, *, first=None, last=None, gender=None, dob=None, district=None,
               role=None, scenario="original") -> Person:
        rng = self.rng
        if gender is None:
            gender = rng.choices(["Male", "Female", "Other"], [48, 48, 4])[0]
        if first is None:
            pool = MALE if gender == "Male" else FEMALE if gender == "Female" else MALE + FEMALE
            first = rng.choice(pool)
        last = last or rng.choice(LAST)
        district = district or rng.choice(list(DISTRICTS))
        p = Person(
            pid=self.new_pid(), first=first, last=last, gender=gender,
            dob=dob or self.random_dob(), role=role or rng.choices(["Athlete", "Unified Partner"], [75, 25])[0],
            district=district, scenario=scenario,
        )
        if district in ID_DISTRICTS:
            p.student_id = self.new_student_id()
        return p

    # A plain record for a person in a given school year, with light everyday noise.
    def record(self, p: Person, fall: int, scenario: str, noise: bool = True) -> Rec:
        rng = self.rng
        r = Rec(person=p, fall=fall, event=rng.choice(EVENTS), scenario=scenario,
                first=p.first, last=p.last, dob=p.dob, gender=p.gender, role=p.role,
                student_id=p.student_id)
        if noise:
            roll = rng.random()
            if roll < 0.12:
                r.dob_mode = "estimated"     # roster gave grade only
            elif roll < 0.16:
                r.dob_mode = "missing"
            if rng.random() < 0.04:
                r.school_missing = True
            if rng.random() < 0.08:
                r.gender = "Unknown"         # form with no gender column
            if rng.random() < 0.04:
                r.role = "Unknown"
            if p.student_id and rng.random() < 0.3:
                r.student_id = ""            # not every Harborview roster has IDs
        return r


# ---------------------------------------------------------------- scenarios for planted duplicates

def apply_scenario(g: Gen, base: Rec, dup: Rec, scenario: str) -> None:
    rng = g.rng
    p = base.person
    # Planted-duplicate records keep a real DOB unless the scenario is about the DOB,
    # so each case tests one thing.
    dup.dob_mode = "real"
    base.dob_mode = base.dob_mode if scenario in ("exact_repeat",) else "real"
    if scenario == "typo_last":
        dup.last = typo(rng, p.last)
    elif scenario == "typo_first":
        dup.first = typo(rng, p.first)
    elif scenario == "nickname":
        dup.first = rng.choice(NICKNAMES[p.first])
    elif scenario == "initial_only":
        dup.first = p.first[0]
    elif scenario == "names_swapped":
        dup.first, dup.last = p.last, p.first
    elif scenario == "hyphenated_last":
        other = rng.choice([x for x in LAST if x != p.last and "'" not in x])
        dup.last = f"{p.last}-{other}" if rng.random() < 0.5 else f"{other}-{p.last}"
    elif scenario == "dob_swapped":
        dup.dob = p.dob.replace(month=p.dob.day, day=p.dob.month)
    elif scenario == "dob_one_digit":
        dup.dob = dob_one_digit(rng, p.dob)
    elif scenario == "dob_estimated":
        dup.dob_mode = "estimated"
    elif scenario == "dob_missing":
        dup.dob_mode = "missing"
    elif scenario == "school_missing":
        dup.school_missing = True
    elif scenario == "gender_unknown":
        dup.gender = "Unknown"
    elif scenario == "typo_and_dob_digit":
        dup.last = typo(rng, p.last)
        dup.dob = dob_one_digit(rng, p.dob)
    elif scenario == "nickname_and_dob_estimated":
        dup.first = rng.choice(NICKNAMES[p.first])
        dup.dob_mode = "estimated"
    elif scenario == "exact_repeat":
        pass
    else:
        raise ValueError(scenario)


def finish(g: Gen, r: Rec) -> dict:
    """Turn a Rec into a contract row (everything except record_id/source_row)."""
    rng = g.rng
    p = r.person
    g_num = grade_for(p.dob, r.fall)
    grade = grade_text(g_num)
    school_name, school_abbr, county = school_for(p.district, g_num)
    flags = list(r.flags)

    full_raw, reordered = fmt_name_raw(rng, r.first, r.last)
    if reordered:
        flags.append("name_reordered")

    dob = dob_raw = ""
    estimated = "false"
    if r.dob_mode == "real":
        dob = r.dob.isoformat()
        dob_raw = fmt_dob_raw(rng, r.dob)
    elif r.dob_mode == "estimated":
        if grade == "12+":
            flags.append("grade_12plus")   # no estimate possible
        else:
            dob = date(r.fall - (0 if grade == "K" else int(grade)) - 5, 10, 31).isoformat()
            estimated = "true"
    if grade == "12+" and "grade_12plus" not in flags:
        flags.append("grade_12plus")

    if r.school_missing:
        school_name = school_raw = county = ""
        flags.append("school_missing")
    else:
        school_raw = school_abbr if rng.random() < 0.5 else school_name

    event = f"{r.event} {r.fall + 1}"
    return {
        "first_name": r.first,
        "last_name": r.last,
        "full_name_raw": full_raw,
        "name_key": norm(f"{r.first} {r.last}"),
        "dob": dob,
        "dob_is_estimated": estimated,
        "dob_raw": dob_raw,
        "grade": grade,
        "gender": r.gender,
        "role": r.role,
        "school_name": school_name,
        "school_raw": school_raw,
        "county": county,
        "student_id": r.student_id,
        "event": event,
        "school_year": f"{r.fall}-{(r.fall + 1) % 100:02d}",
        "source_file": f"{slug(school_name or p.district)}_{slug(event)}.xlsx",
        "cleaning_flags": ";".join(flags),
        "person_id": "",
        "_pid": p.pid,
        "_scenario": r.scenario,
    }


# ---------------------------------------------------------------- build

DUP_SCENARIOS = {
    # scenario: how many people get one planted duplicate of this kind
    "exact_repeat": 40,
    "typo_last": 10,
    "typo_first": 8,
    "nickname": 10,
    "initial_only": 4,
    "names_swapped": 4,
    "hyphenated_last": 4,
    "dob_swapped": 8,
    "dob_one_digit": 8,
    "dob_estimated": 10,
    "dob_missing": 6,
    "school_missing": 8,
    "gender_unknown": 4,
    "typo_and_dob_digit": 4,
    "nickname_and_dob_estimated": 4,
}
N_SINGLES = 134          # people who appear exactly once
N_THREE_RECORDS = 12     # people seen in all three school years
N_TWINS = 8
N_COMMON_NAME = 8        # same first + last name, different people
N_SAME_NAME_SAME_SCHOOL = 4  # same name + same school, one DOB missing/estimated (hardest case)
N_SIBLINGS = 8           # same last name + school, different first name and DOB
N_SAME_NAME_SAME_YEAR = 4
N_AGED_OUT = 2           # minor case: already 22+


def build(seed: int = SEED) -> tuple[list[dict], list[dict]]:
    g = Gen(seed)
    rng = g.rng
    recs: list[Rec] = []

    def one_record(p: Person, scenario: str) -> Rec:
        r = g.record(p, rng.choice(FALL_YEARS), scenario)
        recs.append(r)
        return r

    # Planted duplicates: a base record + one duplicate in another year/event.
    for scenario, n in DUP_SCENARIOS.items():
        for _ in range(n):
            if scenario.startswith("nickname"):
                gender = rng.choice(["Male", "Female"])
                pool = [x for x in (MALE if gender == "Male" else FEMALE) if x in NICKNAMES]
                p = g.person(first=rng.choice(pool), gender=gender)
            elif scenario == "dob_swapped":
                p = g.person()
                while p.dob.day > 12 or p.dob.day == p.dob.month:
                    p.dob = g.random_dob()
            elif scenario == "typo_first":
                p = g.person()
                while len(p.first) < 5:
                    p.first = rng.choice(MALE if p.gender == "Male" else FEMALE)
            else:
                p = g.person()
            years = rng.sample(FALL_YEARS, 2)
            base = g.record(p, years[0], "original")
            dup = g.record(p, years[1], scenario, noise=False)
            dup.event = base.event if rng.random() < 0.3 else rng.choice(EVENTS)
            apply_scenario(g, base, dup, scenario)
            recs += [base, dup]

    # People seen in all three years (chains A=B=C).
    for _ in range(N_THREE_RECORDS):
        p = g.person()
        for fall in FALL_YEARS:
            recs.append(g.record(p, fall, "three_years"))

    # Look-alikes: different people who look similar.
    for _ in range(N_TWINS):
        a = g.person(scenario="twin")
        gender_b = a.gender if rng.random() < 0.5 else ("Female" if a.gender == "Male" else "Male")
        pool = [x for x in (MALE if gender_b == "Male" else FEMALE) if x[0] != a.first[0]]
        b = g.person(first=rng.choice(pool), last=a.last, gender=gender_b, dob=a.dob,
                     district=a.district, scenario="twin")
        fall = rng.choice(FALL_YEARS)
        for person in (a, b):
            r = g.record(person, fall, "twin", noise=False)
            recs.append(r)
    for _ in range(N_COMMON_NAME):
        first, last = rng.choice(["Michael", "Daniel", "Olivia", "Sophia", "Ethan", "Emily"]), \
            rng.choice(["Smith", "Johnson", "Garcia", "Nguyen", "Rodriguez"])
        gender = "Male" if first in MALE else "Female"
        a = g.person(first=first, last=last, gender=gender, scenario="common_name")
        b = g.person(first=first, last=last, gender=gender, scenario="common_name",
                     district=rng.choice([d for d in DISTRICTS if d != a.district]))
        one_record(a, "common_name")
        one_record(b, "common_name")
    for _ in range(N_SAME_NAME_SAME_YEAR):
        a = g.person(scenario="same_name_same_year")
        dob_b = a.dob
        while dob_b == a.dob or abs((dob_b - a.dob).days) < 60:
            dob_b = date(a.dob.year, rng.randint(1, 12), rng.randint(1, 28))
        b = g.person(first=a.first, last=a.last, gender=a.gender, dob=dob_b,
                     district=rng.choice([d for d in DISTRICTS if d != a.district]),
                     scenario="same_name_same_year")
        recs.append(g.record(a, rng.choice(FALL_YEARS), "same_name_same_year", noise=False))
        recs.append(g.record(b, rng.choice(FALL_YEARS), "same_name_same_year", noise=False))
    for i in range(N_SAME_NAME_SAME_SCHOOL):
        a = g.person(scenario="same_name_same_school")
        dob_b = a.dob + timedelta(days=rng.randint(400, 800) * rng.choice([-1, 1]))
        b = g.person(first=a.first, last=a.last, gender=a.gender, dob=dob_b,
                     district=a.district, scenario="same_name_same_school")
        # same grade band so they land at the same school in the same year
        fall = rng.choice(FALL_YEARS)
        ra = g.record(a, fall, "same_name_same_school", noise=False)
        rb = g.record(b, fall, "same_name_same_school", noise=False)
        rb.dob_mode = "missing" if i % 2 == 0 else "estimated"
        recs += [ra, rb]
    for _ in range(N_SIBLINGS):
        a = g.person(scenario="sibling")
        dob_b = a.dob + timedelta(days=rng.randint(400, 1100) * rng.choice([-1, 1]))
        b = g.person(last=a.last, dob=dob_b, district=a.district, scenario="sibling")
        while b.first[0] == a.first[0]:
            b.first = rng.choice(MALE + FEMALE)
        fall = rng.choice(FALL_YEARS)
        recs.append(g.record(a, fall, "sibling"))
        recs.append(g.record(b, fall, "sibling"))

    # Already 22+ (minor case for the age report).
    for _ in range(N_AGED_OUT):
        p = g.person(dob=g.random_dob(min_age=22, max_age=22), role="Athlete")
        r = g.record(p, 2025, "aged_out", noise=False)
        recs.append(r)

    # Everyone else appears once.
    for _ in range(N_SINGLES):
        one_record(g.person(), "original")

    rows = [finish(g, r) for r in recs]

    # source_row: position within each fake roster file (header is row 1)
    per_file: dict[str, int] = defaultdict(lambda: 1)
    for row in rows:
        per_file[row["source_file"]] += 1
        row["source_row"] = str(per_file[row["source_file"]])

    rng.shuffle(rows)
    for i, row in enumerate(rows, 1):
        row["record_id"] = f"rec_{i:06d}"

    counts = Counter(r["_pid"] for r in rows)
    key = [{
        "record_id": r["record_id"],
        "true_person_id": r["_pid"],
        "records_for_person": counts[r["_pid"]],
        "scenario": r["_scenario"],
    } for r in rows]
    clean = [{c: r[c] for c in CONTRACT_COLUMNS} for r in rows]
    return clean, key


def main() -> None:
    clean, key = build()
    with (HERE / "participants_clean.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=CONTRACT_COLUMNS)
        w.writeheader()
        w.writerows(clean)
    with (HERE / "answer_key.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["record_id", "true_person_id", "records_for_person", "scenario"])
        w.writeheader()
        w.writerows(key)

    people = Counter(k["true_person_id"] for k in key)
    sizes = Counter(people.values())
    print(f"{len(clean)} records, {len(people)} real people")
    for n in sorted(sizes):
        print(f"  {sizes[n]} people with {n} record(s)")


if __name__ == "__main__":
    main()
