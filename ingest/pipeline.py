"""Run ingest on a folder of rosters: find each file's roster tables, clean every row,
write outputs."""

from __future__ import annotations

import csv
import sys
import traceback
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

from . import contract
from .clean import RAW_SIDECAR_COLUMNS, Cleaned, FileContext, Skipped, clean_record
from .configs import ConfigError, FormatConfig, load_configs, match_by_file_name
from .detect import Layout, detect_layout, tab_matches_school
from .readers import SUPPORTED_EXTS, ReadError, Sheet, read_file
from .rules.school_year import parse_school_year
from .rules.schools import SchoolAliases
from .rules.text import header_key

PACKAGE_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIGS = PACKAGE_DIR / "configs"
DEFAULT_ALIASES = PACKAGE_DIR / "reference" / "school_aliases.csv"

CLEAN_FILE = "participants_clean.csv"
RAW_FILE = "participants_raw_values.csv"
REPORT_FILE = "cleaning_report.md"


@dataclass
class SheetResult:
    """One roster table that was imported (or one file that couldn't be)."""

    source_file: str
    config: str = ""
    header_row: int = 0
    rows_in: int = 0  # non-blank rows under the header
    rows_out: int = 0
    blank_rows: int = 0
    skipped: list[tuple[int, str]] = field(default_factory=list)  # (row number, reason)
    columns: dict[str, str] = field(default_factory=dict)  # field -> how it was recognized
    dropped_columns: list[str] = field(default_factory=list)
    school_year: str = ""
    school_year_source: str = ""
    above_table: dict[str, str] = field(default_factory=dict)  # school/event read above the table
    warnings: list[str] = field(default_factory=list)
    error: str = ""


@dataclass
class RunResult:
    input_dir: Path
    out_dir: Path
    today: date
    aliases_path: str
    results: list[SheetResult] = field(default_factory=list)
    tables_without_roster: list[str] = field(default_factory=list)  # 'file#tab' with no roster
    rows: list[dict[str, str]] = field(default_factory=list)
    raw_rows: list[dict[str, str]] = field(default_factory=list)
    unmapped_schools: Counter = field(default_factory=Counter)
    unmapped_school_files: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    flag_counts: Counter = field(default_factory=Counter)
    started_at: datetime = field(default_factory=datetime.now)

    @property
    def failed(self) -> list[SheetResult]:
        return [r for r in self.results if r.error]

    @property
    def imported(self) -> list[SheetResult]:
        return [r for r in self.results if not r.error]

    @property
    def outputs(self) -> dict[str, Path]:
        return {
            "clean": self.out_dir / CLEAN_FILE,
            "raw": self.out_dir / RAW_FILE,
            "report": self.out_dir / REPORT_FILE,
        }


def discover_files(input_dir: Path) -> list[Path]:
    """Every file under the folder (recursively), skipping hidden files and Office lock files."""
    files = []
    for p in input_dir.rglob("*"):
        rel = p.relative_to(input_dir)
        if not p.is_file() or any(part.startswith((".", "__")) for part in rel.parts):
            continue
        if p.name.startswith("~$"):
            continue
        files.append(p)
    return sorted(files, key=lambda p: p.relative_to(input_dir).as_posix().lower())


def _school_year(layout: Layout, rel: str, cli_school_year: str | None) -> tuple[str, str]:
    """Table-level school year: written above the table > --school-year > file name."""
    if layout.info.school_year:
        return layout.info.school_year, f"above the table: '{layout.info.school_year_from}'"
    if cli_school_year:
        return cli_school_year, "--school-year option"
    from_name = parse_school_year(Path(rel).name, whole_value=False)
    if from_name:
        return from_name, "file name"
    return "", "not found"


def _ingest_table(
    sheet: Sheet,
    layout: Layout,
    source_file: str,
    cfg: FormatConfig | None,
    multi_tab: bool,
    rel: str,
    cli_school_year: str | None,
    today: date,
    aliases: SchoolAliases,
    run: RunResult,
    upload_district: str = "",
) -> None:
    result = SheetResult(source_file, config=cfg.name if cfg else "", header_row=sheet.source_row(layout.header_index))
    result.columns = dict(layout.how)
    result.dropped_columns = layout.dropped
    result.warnings += sheet.warnings
    result.school_year, result.school_year_source = _school_year(layout, rel, cli_school_year)
    if "school_year" in layout.columns:
        result.school_year_source = f"row column, else {result.school_year_source}"
    run.results.append(result)

    defaults = cfg.defaults if cfg else {}
    info = layout.info
    default_school_flags: list[str] = []
    if info.school:
        result.above_table["school"] = info.school
        if sheet.is_tab and multi_tab and not tab_matches_school(sheet.name, info.school):
            default_school_flags.append("school_sheet_mismatch")
            result.warnings.append(
                f"Tab '{sheet.name}' says School Name '{info.school}'. Those don't look like the same "
                "school; the School Name was used. Check which is right."
            )
    if info.event:
        result.above_table["event"] = info.event
    default_school = info.school or defaults.get("school", "")
    district = (cfg.district if cfg else "") or upload_district

    name_fields = ["full_name"] if "full_name" in layout.columns else ["first_name", "last_name"]
    ctx = FileContext(
        source_file=source_file,
        today=today,
        school_year=result.school_year,
        default_school=default_school,
        default_school_flags=default_school_flags,
        default_event=info.event or defaults.get("event", ""),
        default_role=defaults.get("role", ""),
        district=district,
        name_order=cfg.name_order if cfg else "first_last",
        value_maps=cfg.value_maps if cfg else {},
        dob_1031_is_placeholder=cfg.dob_1031_is_placeholder if cfg else False,
        extra_flags=list(sheet.extra_flags),
        name_header_keys=frozenset(header_key(layout.headers[layout.columns[f]]) for f in name_fields),
    )

    for i in range(layout.header_index + 1, len(sheet.rows)):
        cells = sheet.rows[i]
        values = {f: (cells[c] if c < len(cells) else None) for f, c in layout.columns.items()}
        source_row = sheet.source_row(i)
        outcome = clean_record(values, source_row, ctx, aliases)
        if outcome is None:
            result.blank_rows += 1
            continue
        result.rows_in += 1
        if isinstance(outcome, Skipped):
            result.skipped.append((source_row, outcome.reason))
            continue
        assert isinstance(outcome, Cleaned)
        result.rows_out += 1
        run.rows.append(outcome.row)
        run.raw_rows.append(outcome.raw)
        if outcome.row["cleaning_flags"]:
            run.flag_counts.update(outcome.row["cleaning_flags"].split(contract.FLAG_SEPARATOR))
        if outcome.unmapped_school:
            run.unmapped_schools[outcome.unmapped_school] += 1
            run.unmapped_school_files[outcome.unmapped_school].add(source_file)


def _ingest_file(
    path: Path,
    rel: str,
    configs: list[FormatConfig],
    aliases: SchoolAliases,
    school_year: str | None,
    today: date,
    run: RunResult,
    district: str = "",
) -> None:
    """Imports one file. Any problem with it is recorded as "not imported" so the other
    files in the folder still go in (one odd file must never sink the whole batch)."""
    n_results, n_rows, n_raw, n_without = len(run.results), len(run.rows), len(run.raw_rows), len(run.tables_without_roster)
    flags_before, unmapped_before = run.flag_counts.copy(), run.unmapped_schools.copy()
    unmapped_files_before = {k: set(v) for k, v in run.unmapped_school_files.items()}
    try:
        _ingest_file_inner(path, rel, configs, aliases, school_year, today, run, district)
    except Exception as e:  # noqa: BLE001 - reported per file, with the type, so it can be fixed
        # Undo anything half-imported from this file, then report it.
        del run.results[n_results:], run.rows[n_rows:], run.raw_rows[n_raw:], run.tables_without_roster[n_without:]
        run.flag_counts, run.unmapped_schools = flags_before, unmapped_before
        run.unmapped_school_files = defaultdict(set, unmapped_files_before)
        # The traceback goes to stderr (server logs), not the report: it never holds row data
        # by design, but stderr is where developers look.
        traceback.print_exc(file=sys.stderr)
        kind = "ran out of memory" if isinstance(e, MemoryError) else f"{type(e).__name__}"
        run.results.append(SheetResult(
            rel,
            error=f"Unexpected problem reading this file ({kind}). The other files were imported. "
            "Try saving it again as .xlsx or CSV UTF-8; if that doesn't help, send it to the team.",
        ))


def _ingest_file_inner(
    path: Path,
    rel: str,
    configs: list[FormatConfig],
    aliases: SchoolAliases,
    school_year: str | None,
    today: date,
    run: RunResult,
    district: str = "",
) -> None:
    try:
        cfg = match_by_file_name(path.name, configs)
        sheets = read_file(path, cfg.sheet if cfg else None)
    except (ReadError, ConfigError) as e:
        run.results.append(SheetResult(rel, error=str(e)))
        return

    multi = len(sheets) > 1
    multi_tab = sum(s.is_tab for s in sheets) > 1
    imported_any = False
    without_roster = []
    for sheet in sheets:
        source_file = f"{rel}#{sheet.name}" if multi else rel
        layout = detect_layout(
            sheet.rows, today, overrides=cfg.columns if cfg else None, header_row=cfg.header_row if cfg else None
        )
        if layout is None:
            without_roster.append(source_file)
            continue
        imported_any = True
        _ingest_table(sheet, layout, source_file, cfg, multi_tab, rel, school_year, today, aliases, run, district)

    if not imported_any:
        run.results.append(SheetResult(
            rel,
            config=cfg.name if cfg else "",
            error="No roster table found: no row near the top has a name column header "
            "(e.g. 'Name', 'Student Name', 'First Name' + 'Last Name').",
        ))
    else:
        run.tables_without_roster += without_roster


def _write_csv(path: Path, columns: list[str], rows: list[dict[str, str]]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def run(
    input_dir: str | Path,
    out_dir: str | Path = "output",
    configs_dir: str | Path = DEFAULT_CONFIGS,
    aliases_path: str | Path = DEFAULT_ALIASES,
    school_year: str | None = None,
    today: date | None = None,
    write: bool = True,
    district: str = "",
) -> RunResult:
    """Ingest every roster under input_dir. Raises ConfigError / AliasTableError for setup
    problems; problems with individual files are recorded in the result instead."""
    from .report import write_report  # local import keeps report formatting separate

    input_dir, out_dir = Path(input_dir), Path(out_dir)
    if not input_dir.is_dir():
        raise FileNotFoundError(f"Roster folder not found: {input_dir}")
    if school_year:
        normalized = parse_school_year(school_year)
        if not normalized:
            raise ValueError(f"--school-year '{school_year}' isn't a school year like 2025-26")
        school_year = normalized
    today = today or date.today()

    configs = load_configs(Path(configs_dir))
    aliases = SchoolAliases.load(aliases_path)
    result = RunResult(input_dir, out_dir, today, str(aliases_path))

    for path in discover_files(input_dir):
        if path.suffix.lower() not in SUPPORTED_EXTS and path.suffix.lower() in ("", ".md", ".txt", ".toml", ".json"):
            continue  # notes or settings sitting next to the rosters, not rosters
        rel = path.relative_to(input_dir).as_posix()
        _ingest_file(path, rel, configs, aliases, school_year, today, result, district.strip())

    errors = contract.validate_rows(contract.PARTICIPANT_COLUMNS, result.rows)
    if errors:  # a bug in ingest, not in the data
        raise AssertionError("ingest produced rows that break the contract:\n" + "\n".join(errors))

    if write:
        out_dir.mkdir(parents=True, exist_ok=True)
        _write_csv(result.outputs["clean"], contract.PARTICIPANT_COLUMNS, result.rows)
        _write_csv(result.outputs["raw"], RAW_SIDECAR_COLUMNS, result.raw_rows)
        write_report(result, result.outputs["report"])
    return result
