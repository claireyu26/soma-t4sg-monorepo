"""Generate the FAKE rosters in samples/synthetic/rosters/.

Each file copies the layout of an example roster the team was given: the same tabs,
title rows, header position, column headers and the way values are written (and
mistakes, like a School Name box copied from another tab). Every student, teacher and
contact is made up: random pairings of common first and last names, random birthdays,
phone numbers in the fictional 555-01xx range, emails at example.org. Output is
deterministic (fixed seed). Run from the repo root:

    python -m ingest.synthetic.generate_rosters

It also plants the same students across files and within files (nicknames, typos,
missing or swapped DOBs) and look-alikes (twins, common names), and writes an answer
key so the team can check dedup end to end: samples/synthetic/rosters_answer_key.csv.
"""

from __future__ import annotations

import argparse
import csv
import random
import zipfile
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from pathlib import Path
from xml.sax.saxutils import escape

import openpyxl

SEED = 20251117
FALL = 2025  # rosters are for the 2025-26 school year
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO_ROOT / "samples" / "synthetic" / "rosters"
ANSWER_KEY = REPO_ROOT / "samples" / "synthetic" / "rosters_answer_key.csv"

FIRST_MALE = [
    "James", "John", "Michael", "William", "David", "Joseph", "Daniel", "Matthew", "Anthony",
    "Christopher", "Joshua", "Andrew", "Ryan", "Nicholas", "Tyler", "Brandon", "Jacob", "Ethan",
    "Noah", "Liam", "Mason", "Logan", "Lucas", "Aiden", "Jayden", "Carlos", "Luis", "José", "Juan",
    "Miguel", "Diego", "Mateus", "Tiago", "João", "Brian", "Wilner", "Jamal", "DeShawn", "Marcus",
    "Darius", "Khalil", "Omar", "Minh", "Wei", "Arjun", "Samuel", "Benjamin", "Alexander",
    "Zachary", "Jonathan", "Robert", "Thomas", "Patrick", "Sean", "Connor", "Owen", "Caleb",
    "Kelvin", "Edson", "Nilton", "Jeferson", "Kenley", "Ronaldo",
]
FIRST_FEMALE = [
    "Emma", "Olivia", "Ava", "Sophia", "Isabella", "Abigail", "Emily", "Madison", "Elizabeth",
    "Ashley", "Jessica", "Samantha", "Sarah", "Lauren", "Kayla", "Brianna", "Gabriela", "Mariana",
    "Inês", "Sofia", "Valentina", "Camila", "Daniela", "Lucia", "Fatima", "Aaliyah", "Nia",
    "Imani", "Jasmine", "Destiny", "Linh", "Mai", "Priya", "Ananya", "Grace", "Chloe", "Natalie",
    "Katherine", "Rebecca", "Rachel", "Julia", "Nicole", "Megan", "Kaitlyn", "Brooke", "Sydney",
    "Zoe", "Lily", "Ella", "Rosa", "Esperanza", "Naomi", "Yasmin", "Kiara", "Djeneba", "Nayeli",
]
FIRST_OTHER = ["Jordan", "Riley", "Casey", "Avery", "Quinn", "Rowan"]
LAST = [
    "Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez",
    "Martinez", "Hernandez", "Lopez", "Gonzalez", "Wilson", "Anderson", "Thomas", "Taylor", "Moore",
    "Jackson", "Martin", "Lee", "Perez", "Thompson", "White", "Harris", "Sanchez", "Clark", "Ramirez",
    "Lewis", "Robinson", "Walker", "Young", "Allen", "King", "Wright", "Scott", "Torres", "Nguyen",
    "Hill", "Flores", "Green", "Adams", "Nelson", "Baker", "Hall", "Rivera", "Campbell", "Mitchell",
    "Carter", "Roberts", "Murphy", "Sullivan", "O'Brien", "McCarthy", "Kelly", "Walsh", "Ryan",
    "Fitzgerald", "Doherty", "Pereira", "Silva", "Santos", "Costa", "Fernandes", "Gonçalves",
    "Teixeira", "Barros", "Pierre", "Jean-Baptiste", "Joseph", "Charles", "Louis", "Tran", "Pham",
    "Huynh", "Chen", "Wang", "Patel", "Shah", "Kim", "Park", "Ramos", "Cruz", "Morales", "Ortiz",
    "Reyes", "Diaz", "Vargas", "Castillo", "D'Angelo", "Russo", "Romano", "Marino", "Greco",
    "Cohen", "Levine", "Murray", "Burke", "Quinn", "Brennan", "Ahmed", "Hassan", "Ali", "Okafor",
    "Mensah", "Mendes", "Monteiro", "Andrade", "Lima", "Muñoz", "Peña", "MacDonald", "Depina",
]
SECOND_SURNAMES = ["Fernandes", "Santos", "Pires", "Correia", "Rodrigues", "Barbosa", "Reyes", "Figueroa", "Vaz", "Mendes"]
PARTICLE_SURNAMES = ["Dos Santos", "De Pina", "Da Lomba", "De La Cruz", "St Louis", "Saint Germain"]
TEACHERS = [
    "Abbott", "Barlow", "Castellano", "Delaney", "Eastman", "Fairbanks", "Galvin", "Hollis",
    "Iverson", "Jarvis", "Kowalski", "Lindqvist", "Moreland", "Nakamura", "Ostrowski", "Pruitt",
]
NICKNAMES = {
    "Michael": "Mike", "William": "Will", "Robert": "Rob", "Joseph": "Joe", "Daniel": "Danny",
    "Matthew": "Matt", "Anthony": "Tony", "Christopher": "Chris", "Nicholas": "Nick",
    "Alexander": "Alex", "Jonathan": "Jon", "Zachary": "Zach", "Benjamin": "Ben", "Samuel": "Sam",
    "Joshua": "Josh", "Andrew": "Drew", "Jacob": "Jake", "Thomas": "Tom", "Patrick": "Pat",
    "Elizabeth": "Liz", "Katherine": "Katie", "Samantha": "Sam", "Abigail": "Abby",
    "Jessica": "Jess", "Rebecca": "Becca", "Gabriela": "Gabby", "Daniela": "Dani", "Nicole": "Nikki",
    "Natalie": "Nat",
}


@dataclass
class Person:
    pid: str
    first: str
    last: str
    gender: str  # Male / Female / Other
    dob: date
    grade: str  # "K", "1".."12", "12+", "SP", "Post Grad", "14"
    role: str  # Athlete / Unified Partner
    school: str = ""
    student_id: str = ""


@dataclass
class Appearance:
    """One row about a person. The flags tell a writer what to do differently."""

    person: Person
    planted: str = ""  # answer-key note, e.g. "duplicate_nickname", "lookalike_twin"
    no_dob: bool = False
    swap_day_month: bool = False
    no_school: bool = False
    extras: dict = field(default_factory=dict)  # "name" / "first" / "last" overrides, "dob_raw"


@dataclass
class KeyRow:
    source_file: str
    source_row: int
    true_person_id: str
    planted: str


class Generator:
    def __init__(self, seed: int = SEED):
        self.rng = random.Random(seed)
        self.used_names: set[tuple[str, str]] = set()
        self.next_id = 1

    def pick(self, options, weights=None):
        return self.rng.choices(options, weights=weights)[0]

    def _dob_for_grade(self, grade: str) -> date:
        rng = self.rng
        if grade in ("12+", "Post Grad", "14"):
            return date(rng.randint(FALL - 21, FALL - 18), 1, 1) + timedelta(days=rng.randint(0, 364))
        if grade == "SP":
            return date(rng.randint(FALL - 20, FALL - 13), 1, 1) + timedelta(days=rng.randint(0, 364))
        g = 0 if grade == "K" else int(grade)
        return date(FALL - g - 6, 9, 1) + timedelta(days=rng.randint(0, 364))  # 5 by Sept 1 for K

    def last_name(self, double_share: float = 0.0) -> str:
        r = self.rng.random()
        if r < double_share:
            return f"{self.pick(LAST)} {self.pick(SECOND_SURNAMES)}"
        if r < double_share + 0.03:
            return self.pick(PARTICLE_SURNAMES)
        return self.pick(LAST)

    def person(
        self, grades, partner_share=0.35, double_share=0.0, first="", last="", gender="", dob=None, grade="",
    ) -> Person:
        rng = self.rng
        gender = gender or rng.choices(["Male", "Female", "Other"], weights=[48, 48, 4])[0]
        pool = {"Male": FIRST_MALE, "Female": FIRST_FEMALE, "Other": FIRST_OTHER}[gender]
        while True:
            f, l = first or rng.choice(pool), last or self.last_name(double_share)
            if (f, l) not in self.used_names or (first and last):
                break
        self.used_names.add((f, l))
        grade = grade or rng.choice(grades)
        young = grade in ("K", "1", "2")
        role = "Athlete" if young or grade in ("12+", "Post Grad", "SP", "14") or rng.random() > partner_share else "Unified Partner"
        pid = f"P{self.next_id:04d}"
        self.next_id += 1
        return Person(pid, f, l, gender, dob or self._dob_for_grade(grade), grade, role)

    def typo(self, word: str) -> str:
        letters = [i for i, ch in enumerate(word) if ch.isalpha()]
        if len(letters) < 4:
            return word + word[-1]
        i = self.rng.choice(letters[1:-2])
        if self.rng.random() < 0.5:
            return word[:i] + word[i + 1] + word[i] + word[i + 2:]
        return word[:i] + word[i + 1:]


def _dt(d: date) -> datetime:
    return datetime(d.year, d.month, d.day)


def _mdy(d: date, year_digits: int = 4) -> str:
    return f"{d.month}/{d.day}/{d.year if year_digits == 4 else d.year % 100:02d}"


def _first_last(a: Appearance) -> tuple[str, str]:
    return a.extras.get("first", a.person.first), a.extras.get("last", a.person.last)


# ---------------------------------------------------------------------------
# Writers. Each returns answer-key rows.
# ---------------------------------------------------------------------------


def write_bellingham(g: Generator, bell: list[Appearance], bmr: list[Appearance], path: Path) -> list[KeyRow]:
    """Two tabs, Name / School / Grade, no DOB, gender or role. 'Bellingham' writes
    'First Last' with stray trailing spaces and blank schools; 'BMR' writes 'Last, First'."""
    wb = openpyxl.Workbook()
    key = []
    ws = wb.active
    ws.title = "Bellingham"
    ws.append(["Name", "School", "Grade"])
    for a in bell:
        first, last = _first_last(a)
        name = a.extras.get("name", f"{first} {last}" + (" " if g.rng.random() < 0.2 else ""))
        school = None if a.no_school else a.person.school or None
        grade: object = a.person.grade if not a.person.grade.isdigit() else int(a.person.grade)
        ws.append([name, school, grade])
        key.append(KeyRow(f"{path.name}#Bellingham", ws.max_row, a.person.pid, a.planted))
    ws = wb.create_sheet("BMR")
    ws.append(["Name", "School ", "Grade"])  # the real tab has a trailing space here too
    for a in bmr:
        first, last = _first_last(a)
        style = g.pick(["Last, First", "Last, first", "First Last"], [88, 8, 4])
        name = {"Last, First": f"{last}, {first}", "Last, first": f"{last}, {first.lower()}", "First Last": f"{first} {last}"}[style]
        grade = a.person.grade if not a.person.grade.isdigit() else int(a.person.grade)
        ws.append([name, a.person.school, grade])
        key.append(KeyRow(f"{path.name}#BMR", ws.max_row, a.person.pid, a.planted))
    wb.save(path)
    return key


def write_brockton(g: Generator, tabs: dict[str, tuple[str, list[Appearance]]], path: Path) -> list[KeyRow]:
    """Tabs 'MS and HS' and 'Elem': title row with the event date, blank row, header on
    row 3, blank row 4, then students. Names sometimes carry a nickname in parentheses."""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    key = []
    for tab, (title, apps) in tabs.items():
        ws = wb.create_sheet(tab)
        width = 10 if tab == "MS and HS" else 5
        ws.append([title] + [None] * (width - 1))
        ws.append([None] * width)
        ws.append(["Student Name", "DOB", "Grade", "School", "Teacher"] + [None] * (width - 5))
        ws.append([None] * width)
        teachers = {s: g.pick(TEACHERS) for s in {a.person.school for a in apps}}
        for n, a in enumerate(apps):
            first, last = _first_last(a)
            name = a.extras.get("name", f"{first} {last}")
            if a.extras.get("nickname"):
                name = f"{first} ({a.extras['nickname']}) {last}"
            if g.rng.random() < 0.05:
                name += " "
            grade: object = int(a.person.grade) if a.person.grade.isdigit() else a.person.grade
            row = [name, None if a.no_dob else _dt(a.person.dob), grade, a.person.school, teachers[a.person.school]]
            row += [None] * (width - 5)
            if tab == "MS and HS" and n in (20, 41):
                row[5] = row[9] = "`"  # stray keystrokes off to the side, as in the real file
            ws.append(row)
            if not a.no_dob:
                ws.cell(ws.max_row, 2).number_format = "m/d/yyyy"
            key.append(KeyRow(f"{path.name}#{tab}", ws.max_row, a.person.pid, a.planted))
    wb.save(path)
    return key


UCS_FORM_HEADER = [
    "Classroom Teacher Name (First, Last)", "Student First Name", "Student Last Name", "Gender",
    "Athlete or Partner", "Grade", "Date of Birth (MM/DD/YY)", "Participate in Class",
    "Participate in Unified Game Day",
]


def _ucs_top(g: Generator, school_written: str, program: str, length: str) -> list[list]:
    lead = f"{g.pick(['Dana', 'Chris', 'Pat', 'Morgan', 'Jamie'])} {g.pick(TEACHERS)}"
    return [
        ["Unified Champion Schools - Unified Sports Component"],
        ["Required Rosters DUE 3/16/26"],
        ["All fields are required on this roster document"],
        ["School Name: ", school_written],
        ["Unified Sport Program:", program, None, "(e.g. Young Athletes, Unified Track and Field, Unified PE etc)"],
        ["Estimated length of program at your school:", length, "(recommend a minimum of 6-8 weeks)"],
        ["Game Day Lead for the school - name and email:", None, f"{lead}; {lead.split()[1].lower()}@example.org"],
        ["Game Day Lead phone number:", f"508-555-01{g.rng.randint(0, 99):02d}", None, None, None, None, None,
         "Required Rosters DUE 3/16/26"],
        [],
    ]


def write_ucs(g: Generator, tabs: list[dict], path: Path) -> list[KeyRow]:
    """The UCS registration workbook: an overview tab, then one tab per school with the
    school, program and contact in boxes above the table and the header on row 10."""
    wb = openpyxl.Workbook()
    ov = wb.active
    ov.title = "Deadlines and Overview"
    for r in [
        ["Unified Champion Schools - Unified Sports Component"],
        ["Steps:", "1.) Download and copy this document"],
        [None, "2.) Make document accessible to the other teachers and SOMA staff"],
        [None, "3.) Provide updates to roster by deadline"],
        [None, "4.) Copy additional tabs to add schools to the document"],
        [],
        ["Rosters Due:", "March 16th, 2026"],
    ]:
        ov.append(r)
    key = []
    for tab in tabs:
        ws = wb.create_sheet(tab["tab"])
        for r in _ucs_top(g, tab["school_written"], tab["program"], tab["length"]):
            ws.append(r)
        ws.append(UCS_FORM_HEADER)
        teacher = f"{g.pick(['Alex', 'Robin', 'Terry', 'Lee', 'Sam'])} {g.pick(TEACHERS)}"
        for a in tab["apps"]:
            first, last = _first_last(a)
            if g.rng.random() < 0.15:
                first += " "
            p = a.person
            gender = None if tab.get("no_gender") else p.gender if p.gender != "Other" else None
            role = p.role if g.rng.random() > 0.03 else p.role.lower().replace("unified", "unified")
            if role == "unified partner":
                role = "unified Partner"
            elif role == "Unified Partner" and g.rng.random() < 0.12:
                role = "Unified"  # just "Unified": might mean the sport, so ingest flags it
            dob: object = None if a.no_dob else _dt(p.dob)
            if a.extras.get("dob_year_typo"):
                dob = datetime(2025, p.dob.month, p.dob.day)
            if a.extras.get("broken_date"):
                dob = 6652997  # a mistyped number in a date-formatted cell
            grade = float(p.grade) if p.grade.isdigit() else p.grade
            ws.append([teacher, first, last, gender, role, grade, dob, "yes", "yes"])
            if dob is not None:
                ws.cell(ws.max_row, 7).number_format = "mm/dd/yy"
            key.append(KeyRow(f"{path.name}#{tab['tab']}", ws.max_row, p.pid, a.planted))
    wb.save(path)
    return key


def write_mark_hoyle(g: Generator, apps: list[Appearance], path: Path) -> list[KeyRow]:
    """The UCS registration form for one school, saved as CSV."""
    rows = [r + [None] * (9 - len(r)) for r in _ucs_top(g, "Mark G Hoyle Elementary School", "Young Athletes", "Oct. 2025- May 2026")]
    rows.append(UCS_FORM_HEADER)
    teachers = [f"{g.pick(['Tracy', 'Amy', 'Kelli', 'Laura', 'Jackie'])} {t}" for t in g.rng.sample(TEACHERS, 5)]
    key = []
    for a in apps:
        first, last = _first_last(a)
        p = a.person
        teacher = g.pick(teachers) + (" " if g.rng.random() < 0.4 else "")
        rows.append([
            teacher, first + (" " if g.rng.random() < 0.4 else ""), last + (" " if g.rng.random() < 0.08 else ""),
            {"Male": "M", "Female": "F", "Other": ""}[p.gender], "Athlete" if p.role == "Athlete" else "Partner",
            p.grade, "" if a.no_dob else _mdy(p.dob), "yes", "yes",
        ])
        key.append(KeyRow(path.name, len(rows), p.pid, a.planted))
    with open(path, "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([[("" if c is None else c) for c in r] for r in rows])
    return key


def write_boston(g: Generator, apps: list[Appearance], path: Path) -> list[KeyRow]:
    """Boston Special Games paper forms typed into CSV. We haven't seen a real one yet, so
    this layout is a guess: ALL CAPS names, 2-digit years, student IDs, A/P for role."""
    header = ["STUDENT NAME", "D.O.B.", "SCHOOL", "STUDENT ID", "GRADE", "ATHLETE/PARTNER"]
    rows: list[list[str]] = [header]
    key = []
    for n, a in enumerate(apps, start=1):
        p = a.person
        first, last = _first_last(a)
        style = g.pick(["FIRST LAST", "First Last", "LAST, FIRST", "numbered", "lower"], [45, 30, 12, 7, 6])
        name = {
            "FIRST LAST": f"{first} {last}".upper(), "First Last": f"{first} {last}",
            "LAST, FIRST": f"{last}, {first}".upper(), "numbered": f"{n}. {first} {last}",
            "lower": f"{first} {last}".lower(),
        }[style]
        if a.no_dob:
            dob = ""
        elif a.swap_day_month:
            dob = f"{p.dob.day}/{p.dob.month}/{p.dob.year % 100:02d}"
        else:
            style = g.pick(["m/d/yy", "mm-dd-yy", "m/d/yyyy", "blank", "junk"], [60, 17, 12, 8, 3])
            dob = {
                "m/d/yy": _mdy(p.dob, 2), "mm-dd-yy": f"{p.dob.month:02d}-{p.dob.day:02d}-{p.dob.year % 100:02d}",
                "m/d/yyyy": _mdy(p.dob), "blank": "", "junk": g.pick(["?", f"{p.dob.month}/{p.dob.day}"]),
            }[style]
        rows.append([
            name, dob, "" if a.no_school else p.school, "" if g.rng.random() < 0.1 else p.student_id,
            "" if g.rng.random() < 0.05 else p.grade, "" if g.rng.random() < 0.1 else ("A" if p.role == "Athlete" else "P"),
        ])
        key.append(KeyRow(path.name, len(rows), p.pid, a.planted))
        if n == 25:
            rows.append(header)  # typist pasted the header again
        if n == 47:
            rows.append(["", "6/2/09", "Brighton High", "", "10", "A"])  # name left blank on the form
    with open(path, "w", newline="", encoding="cp1252") as f:  # Excel-on-Windows style CSV
        csv.writer(f).writerows(rows)
    return key


def _docx_paragraph(text: str) -> str:
    return f'<w:p><w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>'


def _docx_table(rows: list[list[str]]) -> str:
    border = "".join(f'<w:{s} w:val="single" w:sz="4" w:space="0" w:color="auto"/>' for s in ("top", "left", "bottom", "right", "insideH", "insideV"))
    grid = "".join('<w:gridCol w:w="2400"/>' for _ in rows[0])
    body = "".join(
        "<w:tr>" + "".join(f'<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr>{_docx_paragraph(c)}</w:tc>' for c in r) + "</w:tr>"
        for r in rows
    )
    return f'<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>{border}</w:tblBorders></w:tblPr><w:tblGrid>{grid}</w:tblGrid>{body}</w:tbl>'


def _write_docx(path: Path, blocks: list[tuple[str, object]]) -> None:
    xml_blocks = "".join(_docx_paragraph(b) if kind == "p" else _docx_table(b) for kind, b in blocks)  # type: ignore[arg-type]
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{xml_blocks}<w:sectPr/></w:body></w:document>"
    )
    parts = {
        "[Content_Types].xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
        ),
        "_rels/.rels": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="word/document.xml"/></Relationships>'
        ),
        "word/document.xml": document,
    }
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in parts.items():
            info = zipfile.ZipInfo(name, date_time=(2025, 11, 17, 0, 0, 0))  # fixed, so output is reproducible
            z.writestr(info, text.encode("utf-8"), zipfile.ZIP_DEFLATED)


def write_bico_docx(g: Generator, groups: list[tuple[str, str, list[Appearance]]], path: Path) -> list[KeyRow]:
    """A Word roster: a title, class headings, students written as lines of text in a few
    different styles (and one style with name / date / gender on separate lines), and two
    classes laid out as tables. Line numbers count non-blank lines outside tables."""
    total = sum(len(apps) for _, _, apps in groups)
    blocks: list[tuple[str, object]] = [
        ("p", "Names for BICO Bowling, BICO Collaborative"),
        ("p", f"Total of {total} participants, all traditional athletes"),
    ]
    key: list[KeyRow] = []
    line = 2
    table_no = 0
    for heading, style, apps in groups:
        if style.startswith("table"):
            table_no += 1
            two_cols = style == "table-split"
            rows = [["Student First", "Student Last", "Gender", "DOB"] if two_cols else ["Name", "Gender", "DOB"]]
            for a in apps:
                first, last = _first_last(a)
                gtxt = {"Male": "M", "Female": "F", "Other": ""}[a.person.gender]
                dob = a.extras.get("dob_raw") or _mdy(a.person.dob, g.pick([4, 2], [75, 25]))
                rows.append([first, last, gtxt, dob] if two_cols else [f"{first} {last}", gtxt, dob])
                key.append(KeyRow(f"{path.name}#table {table_no}", len(rows), a.person.pid, a.planted))
            blocks.append(("p", heading))
            line += 1
            blocks.append(("tbl", rows))
            continue
        blocks.append(("p", heading))
        line += 1
        for a in apps:
            first, last = _first_last(a)
            name = f"{first} ({a.extras['nickname']}) {last}" if a.extras.get("nickname") else f"{first} {last}"
            word = {"Male": "Male", "Female": "Female", "Other": ""}[a.person.gender]
            letter = word[:1]
            dob = a.extras.get("dob_raw") or _mdy(a.person.dob, 4 if style != "dash" else 2)
            if style == "stacked":
                blocks += [("p", name), ("p", dob), ("p", word)]
                key.append(KeyRow(f"{path.name}#text", line + 1, a.person.pid, a.planted))
                line += 3
                continue
            text = {
                "dash": f"{name} - {word.lower() if g.rng.random() < 0.3 else word} {dob}",
                "letter": f"{name} {letter}  {dob}",
                "spaced": f"{name}   {dob}   {word}",
                "paren": f"{name} ({word.lower() if g.rng.random() < 0.5 else word}) {dob}",
            }[style]
            blocks.append(("p", text))
            line += 1
            key.append(KeyRow(f"{path.name}#text", line, a.person.pid, a.planted))
    _write_docx(path, blocks)
    return key


def write_template(g: Generator, apps: list[Appearance], path: Path) -> list[KeyRow]:
    """The hand-entry template, filled in from a PDF roster."""
    with open(REPO_ROOT / "ingest" / "templates" / "roster_template.csv", newline="", encoding="utf-8") as f:
        header = next(csv.reader(f))
    rows: list[list[str]] = [header]
    key = []
    for a in apps:
        p = a.person
        rows.append([
            p.first, p.last, "" if a.no_dob else _mdy(p.dob, g.pick([4, 2], [80, 20])), p.grade,
            {"Male": "M", "Female": "F", "Other": ""}[p.gender], p.role, "E.S. Brown", "", "E.S. Brown Bowling",
            g.pick(["2025-26", "2025-2026"], [80, 20]),
        ])
        key.append(KeyRow(path.name, len(rows), p.pid, a.planted))
    with open(path, "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows(rows)
    return key


# ---------------------------------------------------------------------------
# Building the cast
# ---------------------------------------------------------------------------

HS = ["9", "10", "11", "12"]
MS = ["6", "7", "8"]
ELEM = ["K", "1", "2", "3", "4", "5"]


def _dup(g: Generator, src: Person, kind: str, school: str | None = None) -> Appearance:
    """The same student again, a little different."""
    p = replace(src, school=src.school if school is None else school)
    a = Appearance(p, planted=f"duplicate_{kind}")
    if kind == "nickname":
        a.extras["first"] = NICKNAMES.get(src.first, src.first[:3])
    elif kind == "first_typo":
        a.extras["first"] = g.typo(src.first)
    elif kind == "last_typo":
        a.extras["last"] = g.typo(src.last.split()[0]) + (" " + " ".join(src.last.split()[1:]) if " " in src.last else "")
    elif kind == "dob_missing":
        a.no_dob = True
    elif kind == "dob_swapped":
        a.swap_day_month = True
    elif kind == "school_missing":
        a.no_school = True
    elif kind == "last_name_short":  # "Mateo Pires Barbosa" elsewhere written "Mateo Barbosa"
        a.extras["last"] = src.last.split()[-1]
    return a


def build(g: Generator) -> dict:
    rng = g.rng
    nickname_first = lambda ps: sorted(ps, key=lambda p: p.first not in NICKNAMES)  # noqa: E731

    # --- Bellingham district roster (two tabs) ---------------------------------
    def bell_school(p):
        if rng.random() < 0.18:
            return ""
        if rng.random() < 0.08:
            return "BICO"
        if p.grade in ELEM:
            return g.pick(["", "KMA"], [80, 20])
        return "BMS" if p.grade in MS else "BHS"

    bell = []
    for _ in range(38):
        p = g.person(HS * 2 + MS * 2 + ELEM + ["12+", "12+"])
        p.school = bell_school(p)
        bell.append(p)
    bell[5].last, bell[11].last = "Dos Santos", "Moreira Junior"  # particle surname, "Junior" suffix
    bmr = []
    for _ in range(24):
        p = g.person(ELEM + MS)
        p.school = "Frederick W. Hartnett Middle School" if p.grade in MS else "Millville Elementary School"
        bmr.append(p)
    ood = g.person(["14"], grade="14")
    ood.school = "Out of District New England Center for Children"
    bmr.insert(9, ood)

    # --- Brockton SDG (two tabs) ----------------------------------------------
    ms_hs = []
    for _ in range(42):
        p = g.person(HS + MS * 2 + ["SP", "SP", "Post Grad"], double_share=0.15)
        p.school = "BHS" if p.grade in HS + ["SP", "Post Grad"] else g.pick(["Plouffe", "Ashfield", "North", "East", "South"])
        ms_hs.append(p)
    elem = []
    for _ in range(38):
        p = g.person(ELEM, double_share=0.2)
        p.school = g.pick(["Brookfield", "Baker", "Angelo", "Hancock", "Raymond", "Kennedy", "Davis", "Downey", "Gilmore"])
        elem.append(p)
    twin_src = elem[7]
    twin = g.person([twin_src.grade], last=twin_src.last, dob=twin_src.dob, grade=twin_src.grade,
                    gender="Female" if twin_src.gender == "Male" else "Male")
    twin.school = twin_src.school
    elem.insert(8, twin)

    # --- UCS registration workbook (Bellingham schools, one tab each) ----------
    ucs_bhs = [g.person(HS, partner_share=0.55) for _ in range(14)]
    ucs_bms = [g.person(MS, partner_share=0.6) for _ in range(9)]
    ucs_stall = [g.person(["3", "4", "5"], partner_share=0.5) for _ in range(6)]
    ucs_macy = [g.person(["4", "5"], partner_share=0.5) for _ in range(5)]
    ucs_south = [g.person(["3", "4"], partner_share=0.5) for _ in range(4)]

    # --- Mark Hoyle (UCS form as CSV) -------------------------------------------
    hoyle = [g.person(["K", "1", "2"]) for _ in range(34)]
    hoyle_twin = g.person([hoyle[4].grade], last=hoyle[4].last, dob=hoyle[4].dob, grade=hoyle[4].grade)
    hoyle.insert(5, hoyle_twin)

    # --- Boston (typed forms) ----------------------------------------------------
    boston = []
    for _ in range(50):
        p = g.person(HS * 3 + MS + ["12+"], double_share=0.1)
        p.school = g.pick(["Charlestown High School", "CHARLESTOWN HIGH", "Charlestown HS", "Brighton High School",
                           "BRIGHTON HS", "Madison Park", "MPTVHS"], [20, 15, 10, 20, 10, 18, 7])
        p.student_id = str(rng.randint(100000, 299999))
        boston.append(p)

    # --- BICO bowling (Word) -------------------------------------------------------
    def bico_people(n, grades):
        return [g.person(grades, partner_share=0) for _ in range(n)]

    bico_groups_people = {
        "EDLP": bico_people(5, ["K"]), "SMAP Students": bico_people(4, ["5", "6", "7"]),
        "LREP wood": bico_people(5, MS + HS), "SEAP": bico_people(4, ["1", "2", "3"]),
        "LRTC 18+": bico_people(4, ["12+"]), "TESP": bico_people(7, MS), "LREP Vekeman": bico_people(12, ELEM + MS),
    }

    # --- E.S. Brown (template) -----------------------------------------------------
    esbrown = [g.person(HS + MS + ["12+"], partner_share=0) for _ in range(12)]

    # Look-alikes: two different Michael Smiths (Bellingham BHS and Brockton BHS).
    ms_a = g.person(HS, first="Michael", last="Smith")
    ms_a.school = "BHS"
    ms_b = g.person(HS, first="Michael", last="Smith")
    ms_b.school = "BHS"
    bell.append(ms_a)
    ms_hs.append(ms_b)

    apps = {
        "bell": [Appearance(p, planted="lookalike_common_name" if p is ms_a else "") for p in bell],
        "bmr": [Appearance(p) for p in bmr],
        "ms_hs": [Appearance(p, planted="lookalike_common_name" if p is ms_b else "") for p in ms_hs],
        "elem": [Appearance(p, planted="lookalike_twin" if p in (twin_src, twin) else "") for p in elem],
        "ucs": {
            "BHS": [Appearance(p) for p in ucs_bhs], "BMS": [Appearance(p) for p in ucs_bms],
            "Stall Brook": [Appearance(p) for p in ucs_stall], "Macy": [Appearance(p) for p in ucs_macy],
            "South": [Appearance(p) for p in ucs_south],
        },
        "hoyle": [Appearance(p, planted="lookalike_twin" if p in (hoyle[4], hoyle_twin) else "") for p in hoyle],
        "boston": [Appearance(p) for p in boston],
        "bico": {k: [Appearance(p) for p in v] for k, v in bico_groups_people.items()},
        "esbrown": [Appearance(p) for p in esbrown],
    }
    # Odd values seen in the real files.
    apps["ucs"]["BHS"][3].extras["dob_year_typo"] = True  # DOB typed with this year
    apps["ucs"]["BMS"][2].extras["broken_date"] = True  # unreadable date cell
    apps["bico"]["LREP Vekeman"][11].extras["dob_raw"] = "04/02/20031"  # year typo
    for k, i, nick in (("ms_hs", 3, "Brody"), ("ms_hs", 17, "Rico"), ("elem", 12, "Annie")):
        apps[k][i].extras["nickname"] = nick
    apps["bico"]["SEAP"][2].extras["nickname"] = "AJ"

    # The same students in more than one roster.
    bhs_kids = [p for p in bell if p.school == "BHS" and p is not ms_a]
    for i, p in enumerate(nickname_first(bhs_kids)[:7]):
        kind = ["exact", "nickname", "first_typo", "exact", "last_typo", "nickname", "exact"][i]
        apps["ucs"]["BHS"].append(_dup(g, p, kind))
    for i, p in enumerate([p for p in bell if p.school == "BMS"][:3]):
        apps["ucs"]["BMS"].append(_dup(g, p, ["exact", "first_typo", "exact"][i]))
    for i, p in enumerate([p for p in bell if p.school == "BICO"][:3]):
        apps["bico"]["LREP wood"].append(_dup(g, p, ["exact", "nickname", "exact"][i]))
    two_surnames = [p for p in ms_hs if " " in p.last and p.grade in HS]
    others = [p for p in ms_hs if p.grade in HS and " " not in p.last and p is not ms_b]
    for i, p in enumerate((two_surnames[:2] + nickname_first(others))[:6]):
        kind = ["last_name_short", "exact", "nickname", "dob_swapped", "last_typo", "dob_missing"][i]
        apps["boston"].append(_dup(g, p, kind, school=g.pick(["Charlestown High School", "Brighton High School"])))
    apps["elem"].append(_dup(g, elem[20], "first_typo"))  # listed twice in one tab
    apps["hoyle"].append(_dup(g, hoyle[15], "exact"))  # two teachers both listed the student
    apps["boston"].append(_dup(g, boston[5], "first_typo"))
    apps["boston"].append(_dup(g, boston[12], "dob_missing"))

    # A first name only (ingest leaves it out and lists it in the report).
    solo = g.person(HS)
    solo.school = "BHS"
    apps["bell"].insert(20, Appearance(solo, planted="one_name_only", extras={"name": solo.first}))

    for k in ("ucs",):
        for tab in apps[k].values():
            rng.shuffle(tab)
    return apps


def generate(out_dir: Path = DEFAULT_OUT, answer_key: Path = ANSWER_KEY, seed: int = SEED) -> list[KeyRow]:
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.iterdir():
        if old.is_file():
            old.unlink()
    g = Generator(seed)
    a = build(g)
    key: list[KeyRow] = []
    key += write_bellingham(g, a["bell"], a["bmr"], out_dir / "Bellingham - BMR Traditional Day Games.xlsx")
    key += write_brockton(g, {
        "MS and HS": ("Middle and High Schools - Event Date 5/28/2026", a["ms_hs"]),
        "Elem": ("Elementary Schools - Event Date 6/3/2026", a["elem"]),
    }, out_dir / "Brockton SDG.xlsx")
    key += write_ucs(g, [
        {"tab": "BHS", "school_written": "Bellingham High School", "program": "Unified PE", "length": "Entire School Year", "apps": a["ucs"]["BHS"]},
        {"tab": "BMS", "school_written": "Bellingham Middle School", "program": "Unified PE", "length": "6 weeks", "apps": a["ucs"]["BMS"], "no_gender": True},
        {"tab": "Stall Brook", "school_written": "Stall Brook Elementary School", "program": "Young Athletes", "length": "All Year", "apps": a["ucs"]["Stall Brook"]},
        # Copy-paste mistakes seen in the real workbook:
        {"tab": "Macy", "school_written": "Bellingham Middle School", "program": "Unified PE", "length": "6 weeks", "apps": a["ucs"]["Macy"]},
        {"tab": "South", "school_written": "Dana Whitcomb", "program": "Unified PE", "length": "6 weeks", "apps": a["ucs"]["South"]},
    ], out_dir / "UCS Unified Sports Registration.xlsx")
    key += write_mark_hoyle(g, a["hoyle"], out_dir / "Mark Hoyle Elem UGD 26 roster - SOMA reg.csv")
    key += write_boston(g, a["boston"], out_dir / "boston_special_games_2025-26_typed.csv")
    styles = {"EDLP": "stacked", "SMAP Students": "dash", "LREP wood": "letter", "SEAP": "spaced",
              "LRTC 18+": "spaced", "TESP": "table", "LREP Vekeman": "table-split"}
    groups = [(h, styles[h], a["bico"][h]) for h in ("EDLP", "SMAP Students", "LREP wood", "SEAP", "TESP", "LRTC 18+", "LREP Vekeman")]
    groups.insert(5, ("LREP Bellingham", "paren", a["bico"].pop("LRTC 18+")))
    groups = [gr for gr in groups if gr[0] != "LRTC 18+"]
    key += write_bico_docx(g, groups, out_dir / "BICO Bowling 2025-26.docx")
    key += write_template(g, a["esbrown"], out_dir / "es_brown_bowling_2025-26_from_pdf.csv")

    with open(answer_key, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["source_file", "source_row", "true_person_id", "planted"])
        for k in key:
            w.writerow([k.source_file, k.source_row, k.true_person_id, k.planted])
    return key


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--answer-key", type=Path, default=ANSWER_KEY)
    args = ap.parse_args(argv)
    key = generate(args.out, args.answer_key)
    people = len({k.true_person_id for k in key})
    files = len({k.source_file.split("#")[0] for k in key})
    print(f"Wrote {files} synthetic rosters to {args.out} ({len(key)} student rows, {people} made-up people).")
    print(f"Answer key: {args.answer_key}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
