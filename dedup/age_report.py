"""Age analysis: counts by age band and role, and who is about to age out."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from .config import Config
from .people import Person

ROLES = ["Athlete", "Unified Partner", "Unknown"]


def resolve_as_of(cfg: Config) -> date:
    v = str(cfg.age.get("as_of", "today")).strip().lower()
    return date.today() if v in ("", "today") else date.fromisoformat(v)


def age_on(dob: date, on: date) -> int:
    return on.year - dob.year - ((on.month, on.day) < (dob.month, dob.day))


def birthday(dob: date, age: int) -> date:
    try:
        return dob.replace(year=dob.year + age)
    except ValueError:  # Feb 29 -> Feb 28 in non-leap years
        return dob.replace(year=dob.year + age, day=28)


@dataclass
class AgeReport:
    as_of: date
    method: str
    n_records: int
    n_people: int
    bands: list[str]
    band_counts: dict[str, dict[str, dict[str, int]]]  # "real"/"estimated" -> band -> role -> n
    no_dob: dict[str, int]                              # role -> n
    role_totals: dict[str, dict[str, int]]              # role -> real/estimated/none/total
    aging_out: dict[str, list[tuple[Person, int, date]]]  # "real"/"estimated" -> rows
    aged_out: list[tuple[Person, int, date]]


def build_age_report(people: list[Person], method: str, cfg: Config, n_records: int) -> AgeReport:
    as_of = resolve_as_of(cfg)
    bands = [(str(lbl), int(lo), int(hi)) for lbl, lo, hi in cfg.age["bands"]]
    out_age = int(cfg.age["aging_out_age"])
    window = int(cfg.age["aging_out_years"])

    band_counts = {kind: {b[0]: {r: 0 for r in ROLES} for b in bands} for kind in ("real", "estimated")}
    no_dob = {r: 0 for r in ROLES}
    role_totals = {r: {"real": 0, "estimated": 0, "none": 0, "total": 0} for r in ROLES}
    aging_out: dict[str, list] = {"real": [], "estimated": []}
    aged_out: list = []

    for p in people:
        role = p.role if p.role in ROLES else "Unknown"
        role_totals[role]["total"] += 1
        if not p.dob:
            no_dob[role] += 1
            role_totals[role]["none"] += 1
            continue
        kind = "estimated" if p.dob_estimated else "real"
        role_totals[role][kind] += 1
        age = age_on(p.dob, as_of)
        for lbl, lo, hi in bands:
            if lo <= age <= hi:
                band_counts[kind][lbl][role] += 1
                break
        turns = birthday(p.dob, out_age)
        if age >= out_age:
            aged_out.append((p, age, turns))
        elif age >= out_age - window:
            aging_out[kind].append((p, age, turns))

    for rows in (*aging_out.values(), aged_out):
        rows.sort(key=lambda t: (t[2], t[0].last_name.lower()))

    return AgeReport(
        as_of=as_of, method=method, n_records=n_records, n_people=len(people),
        bands=[b[0] for b in bands], band_counts=band_counts, no_dob=no_dob,
        role_totals=role_totals, aging_out=aging_out, aged_out=aged_out,
    )


# ---------------------------------------------------------------- xlsx

BOLD = Font(bold=True)
TITLE = Font(bold=True, size=13)


def _row(ws, values, bold=False):
    ws.append(values)
    if bold:
        for c in ws[ws.max_row]:
            c.font = BOLD


def _band_table(ws, title, counts, bands):
    _row(ws, [title], bold=True)
    _row(ws, ["Age band", *ROLES, "Total"], bold=True)
    totals = {r: 0 for r in ROLES}
    for b in bands:
        vals = [counts[b][r] for r in ROLES]
        for r in ROLES:
            totals[r] += counts[b][r]
        _row(ws, [b, *vals, sum(vals)])
    _row(ws, ["Total", *[totals[r] for r in ROLES], sum(totals.values())], bold=True)
    ws.append([])


def _people_sheet(wb, title, rows, cfg):
    ws = wb.create_sheet(title)
    out_age = cfg.age["aging_out_age"]
    _row(ws, ["Person (person_id or first record)", "First name", "Last name", "DOB", "Age", f"Turns {out_age} on",
              "Role", "School", "County", "Records", "Record IDs"], bold=True)
    for p, age, turns in rows:
        ws.append([
            p.person_key, p.first_name, p.last_name, p.dob.isoformat(), age, turns.isoformat(),
            p.role, p.school, p.county, len(p.records), "; ".join(r.record_id for r in p.records),
        ])
    if not rows:
        ws.append(["(nobody in this group)"])
    ws.freeze_panes = "A2"
    _autowidth(ws)


def _autowidth(ws):
    for col in ws.columns:
        width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
        ws.column_dimensions[get_column_letter(col[0].column)].width = min(max(width + 2, 8), 60)


def write_age_report(report: AgeReport, path: Path, cfg: Config) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    out_age = cfg.age["aging_out_age"]
    window = cfg.age["aging_out_years"]
    wb = Workbook()

    ws = wb.active
    ws.title = "Age bands"
    ws.append(["Age report"])
    ws["A1"].font = TITLE
    ws.append([f"Ages as of {report.as_of.isoformat()}. {report.n_records} records -> {report.n_people} people."])
    ws.append([report.method])
    ws.append(["Role is each person's most recent role. Estimated DOBs (10/31 placeholder from grade) are counted separately."])
    ws.append([])
    _band_table(ws, "People with a real date of birth", report.band_counts["real"], report.bands)
    _band_table(ws, "People with an estimated date of birth (shown separately)", report.band_counts["estimated"], report.bands)
    _row(ws, ["No date of birth", *[report.no_dob[r] for r in ROLES], sum(report.no_dob.values())], bold=True)
    ws.column_dimensions["A"].width = 28
    for col in "BCDE":
        ws.column_dimensions[col].width = 16

    ws = wb.create_sheet("Athlete vs Unified Partner")
    _row(ws, ["Role", "People", "Real DOB", "Estimated DOB", "No DOB"], bold=True)
    for r in ROLES:
        t = report.role_totals[r]
        ws.append([r, t["total"], t["real"], t["estimated"], t["none"]])
    _row(ws, ["Total", report.n_people,
              *[sum(report.role_totals[r][k] for r in ROLES) for k in ("real", "estimated", "none")]], bold=True)
    _autowidth(ws)

    _people_sheet(wb, f"Aging out ({window} yrs)", report.aging_out["real"], cfg)
    _people_sheet(wb, "Aging out (estimated DOB)", report.aging_out["estimated"], cfg)
    if report.aged_out:  # only shown when there is someone already past the age
        _people_sheet(wb, f"Already {out_age}+", report.aged_out, cfg)

    wb.save(path)
