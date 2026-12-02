"""The cleaning report: what came in, what went out, and what needs Mia's attention.

The report never contains student names, DOBs or IDs. It points at rows by file and
row number only, so it is safe to share with the team.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path
from typing import TYPE_CHECKING

from .flags import FLAGS, SKIP_REASONS

if TYPE_CHECKING:
    from .pipeline import RunResult


def _path(p: str | Path) -> str:
    """Show paths relative to where ingest was run, so the report doesn't leak local
    folder names (like a username) when it's shared."""
    p = Path(p)
    try:
        return p.resolve().relative_to(Path.cwd().resolve()).as_posix()
    except ValueError:
        return p.name if p.is_absolute() else p.as_posix()


def _cell(text: object) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def _table(headers: list[str], rows: list[list[object]]) -> list[str]:
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(_cell(c) for c in row) + " |" for row in rows]
    return lines


def build_report(run: "RunResult") -> str:
    imported, failed = run.imported, run.failed
    files_ok = {r.source_file.split("#")[0] for r in imported}
    rows_in = sum(r.rows_in for r in imported)
    rows_out = sum(r.rows_out for r in imported)
    skipped = sum(len(r.skipped) for r in imported)
    flagged_rows = sum(1 for row in run.rows if row["cleaning_flags"])

    out: list[str] = ["# Ingest cleaning report", ""]
    out.append(f"- Run: {run.started_at:%Y-%m-%d %H:%M} (ages checked as of {run.today.isoformat()})")
    out.append(f"- Roster folder: `{_path(run.input_dir)}`")
    out.append(f"- Output: `{_path(run.outputs['clean'])}`")
    out.append(f"- School alias table: `{_path(run.aliases_path)}`")
    out.append("")

    out += ["## Summary", ""]
    out += _table(
        ["Files imported", "Roster tables", "Files not imported", "Rows in", "Rows out", "Rows left out", "Rows with flags"],
        [[len(files_ok), len(imported), len(failed), rows_in, rows_out, skipped, flagged_rows]],
    )
    out.append("")
    out.append(
        "Rows in = non-blank rows under each file's header row. Rows out = rows in "
        "participants_clean.csv. Blank rows are ignored and not counted."
    )
    out.append("")

    attention = []
    if failed:
        attention.append(f"**{len(failed)} file(s) weren't imported.** See *Files not imported*.")
    if run.unmapped_schools:
        attention.append(
            f"**{len(run.unmapped_schools)} school value(s) aren't in the alias table** "
            f"({sum(run.unmapped_schools.values())} rows). See *School values to add*."
        )
    if skipped:
        attention.append(f"**{skipped} row(s) were left out.** See *Rows left out*.")
    for flag in ("dob_unparsed", "dob_implausible", "name_split_guess", "role_unrecognized",
                 "grade_unrecognized", "gender_other", "school_year_missing"):
        if run.flag_counts.get(flag):
            attention.append(f"{run.flag_counts[flag]} row(s) flagged `{flag}`: {FLAGS[flag][0]}")
    if attention:
        out += ["## Needs attention", ""]
        out += [f"- {a}" for a in attention]
        out.append("")
        out.append(
            "To see the rows behind any flag, open participants_clean.csv and filter the "
            "`cleaning_flags` column."
        )
        out.append("")

    out += ["## Files", ""]
    file_rows = [
        [f"`{r.source_file}`", r.header_row or "(text lines)", r.rows_in, r.rows_out, len(r.skipped),
         f"{r.school_year or 'none'} ({r.school_year_source})", r.config or "-"]
        for r in run.imported
    ]
    out += _table(
        ["File / table", "Header row", "Rows in", "Rows out", "Left out", "School year (from)", "Config"],
        file_rows,
    ) if file_rows else ["No files were imported."]
    out.append("")
    if run.tables_without_roster:
        out.append(
            "Tabs/tables with no roster in them (skipped): "
            + ", ".join(f"`{t}`" for t in run.tables_without_roster)
        )
        out.append("")

    if run.imported:
        out += ["### How columns were read", ""]
        out.append(
            "Ingest finds the header row and works out each column by itself. Check this table "
            "when a roster format is new: a quoted value is the header it used, *contents of column X* "
            "means it recognized the column from its values, and *above the table* means it came from "
            "a box like 'School Name:' over the table."
        )
        out.append("")
        rows = []
        for r in run.imported:
            c = r.columns
            if "full_name" in c:
                name = c["full_name"]
            else:
                name = f"first {c.get('first_name', '-')}, last {c.get('last_name', '-')}"
            school = c.get("school") or (f"'{r.above_table['school']}' (above the table)" if "school" in r.above_table else "-")
            event = c.get("event") or (f"'{r.above_table['event']}' (above the table)" if "event" in r.above_table else "-")
            rows.append([
                f"`{r.source_file}`", name, c.get("dob", "-"), c.get("grade", "-"), c.get("gender", "-"),
                c.get("role", "-"), school, c.get("student_id", "-"), event,
                ", ".join(r.dropped_columns) or "-",
            ])
        out += _table(
            ["File / table", "Name", "DOB", "Grade", "Gender", "Role", "School", "Student ID", "Event", "Not kept"],
            rows,
        )
        out.append("")

    details = [f"- `{r.source_file}`: **{w}**" for r in run.imported for w in r.warnings]
    if details:
        out += ["### Warnings", ""] + details + [""]

    if failed:
        out += ["## Files not imported", ""]
        out += _table(["File", "Why"], [[f"`{r.source_file}`", r.error] for r in failed])
        out.append("")

    if run.unmapped_schools:
        out += ["## School values to add to the alias table", ""]
        out.append(
            f"These school values aren't in `{_path(run.aliases_path)}`, so their rows have a "
            "blank school_name and county. Add a row for each (raw_value, school_name, county) and re-run. "
            "We don't guess what abbreviations mean."
        )
        out.append("")
        rows = [
            [value, count, ", ".join(f"`{f}`" for f in sorted(run.unmapped_school_files[value]))]
            for value, count in sorted(run.unmapped_schools.items(), key=lambda kv: (-kv[1], kv[0].lower()))
        ]
        out += _table(["Raw value", "Rows", "Files"], rows)
        out.append("")

    out += ["## Flags", ""]
    if run.flag_counts:
        rows = [
            [f"`{flag}`", count, FLAGS[flag][0], FLAGS[flag][1]]
            for flag, count in sorted(run.flag_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        out += _table(["Flag", "Rows", "What it means", "What to do"], rows)
    else:
        out.append("No rows were flagged.")
    out.append("")

    all_skipped = [(r.source_file, row, reason) for r in run.imported for row, reason in r.skipped]
    if all_skipped:
        out += ["## Rows left out", ""]
        out.append("These rows aren't in participants_clean.csv. Fix them in the source roster and re-run.")
        out.append("")
        out += _table(
            ["File", "Row", "Reason"],
            [[f"`{f}`", row, SKIP_REASONS[reason]] for f, row, reason in all_skipped],
        )
        out.append("")

    reason_counts = Counter(reason for _, _, reason in all_skipped)
    if reason_counts:
        out.append("Left-out rows by reason: " + ", ".join(f"{k} = {v}" for k, v in sorted(reason_counts.items())))
        out.append("")
    return "\n".join(out)


def write_report(run: "RunResult", path: Path) -> None:
    path.write_text(build_report(run), encoding="utf-8")
