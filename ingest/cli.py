"""Command line: python -m ingest <folder of rosters> [--out output/]"""

from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

from .configs import ConfigError
from .pipeline import DEFAULT_ALIASES, DEFAULT_CONFIGS, run
from .rules.schools import AliasTableError

EXIT_OK, EXIT_SETUP_ERROR, EXIT_SOME_FILES_FAILED = 0, 1, 2


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="python -m ingest",
        description="Clean a folder of school rosters into one participants_clean.csv plus a cleaning report.",
    )
    p.add_argument("input_dir", type=Path, help="folder of roster files (searched recursively)")
    p.add_argument("--out", type=Path, default=Path("output"), help="where to write outputs (default: output/)")
    p.add_argument("--school-year", help="school year for files that don't say, e.g. 2025-26")
    p.add_argument(
        "--district",
        default="",
        help="school district for files whose format config doesn't name one; used to read "
        "district-only school abbreviations in the alias table (e.g. BHS in Brockton)",
    )
    p.add_argument("--configs", type=Path, default=DEFAULT_CONFIGS, help="folder of format configs (*.toml)")
    p.add_argument("--aliases", type=Path, default=DEFAULT_ALIASES, help="school alias table (CSV)")
    p.add_argument(
        "--today", type=date.fromisoformat, default=None,
        help="date to check ages against, YYYY-MM-DD (default: today; used by tests)",
    )
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        result = run(
            args.input_dir, args.out, args.configs, args.aliases,
            school_year=args.school_year, today=args.today, district=args.district,
        )
    except (ConfigError, AliasTableError, FileNotFoundError, ValueError) as e:
        print(f"ingest: {e}", file=sys.stderr)
        return EXIT_SETUP_ERROR

    imported, failed = result.imported, result.failed
    rows_in = sum(r.rows_in for r in imported)
    rows_out = sum(r.rows_out for r in imported)
    files_ok = {r.source_file.split("#")[0] for r in imported}
    print(
        f"Imported {len(files_ok)} of {len(files_ok) + len(failed)} file(s) "
        f"({len(imported)} roster table(s)): {rows_in} rows in, {rows_out} rows out."
    )
    for r in imported:
        config = f"  [config: {r.config}]" if r.config else ""
        print(f"  {r.source_file}  {r.rows_in} in / {r.rows_out} out{config}")
    for t in result.tables_without_roster:
        print(f"  (no roster in {t}, skipped)")
    for r in failed:
        print(f"  NOT IMPORTED  {r.source_file}: {r.error}")
    if result.unmapped_schools:
        print(f"{len(result.unmapped_schools)} school value(s) need adding to the alias table.")
    print("Wrote:")
    for path in result.outputs.values():
        print(f"  {path.as_posix()}")
    return EXIT_SOME_FILES_FAILED if failed else EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
