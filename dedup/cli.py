"""python -m dedup participants_clean.csv --out output/"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .age_report import build_age_report, write_age_report
from .config import DEFAULT_CONFIG, ConfigError, load_config
from .load import InputError, read_participants
from .people import group_people
from .scoring import score_all, write_debug, write_match_candidates


def run(input_path: Path, out_dir: Path, config_path: Path = DEFAULT_CONFIG, debug: bool = False) -> dict:
    cfg = load_config(config_path)
    records = read_participants(input_path)
    pairs = score_all(records, cfg)

    out_dir.mkdir(parents=True, exist_ok=True)
    n_written = write_match_candidates(pairs, out_dir / "match_candidates.csv", cfg)
    if debug:
        write_debug(pairs, out_dir / "match_candidates_debug.csv", cfg)

    same = [(p.record_a, p.record_b) for p in pairs if p.score >= cfg.certain]
    people, method = group_people(records, same)
    report = build_age_report(people, method, cfg, n_records=len(records))
    write_age_report(report, out_dir / "age_report.xlsx", cfg)

    by_band = {
        "certain": sum(p.score >= cfg.certain for p in pairs),
        "review": sum(cfg.review <= p.score < cfg.certain for p in pairs),
        "unlikely": sum(cfg.min_score <= p.score < cfg.review for p in pairs),
    }
    return {
        "records": len(records), "pairs_compared": len(pairs), "pairs_written": n_written,
        "people": report.n_people, **by_band,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="python -m dedup",
        description="Score likely duplicate pairs (1-10) and write an age report.",
    )
    ap.add_argument("input", type=Path, help="participants_clean.csv")
    ap.add_argument("--out", type=Path, default=Path("output"), help="output folder (default: output/)")
    ap.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="config file (default: dedup/config.toml)")
    ap.add_argument("--debug", action="store_true",
                    help="also write match_candidates_debug.csv with points per signal (for tuning)")
    args = ap.parse_args(argv)

    try:
        s = run(args.input, args.out, args.config, args.debug)
    except (InputError, ConfigError, FileNotFoundError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1

    print(f"{s['records']} records -> {s['pairs_compared']} pairs compared -> "
          f"{s['pairs_written']} written to {args.out / 'match_candidates.csv'}")
    print(f"  almost certain: {s['certain']}   review: {s['review']}   unlikely: {s['unlikely']}")
    print(f"{s['people']} people in {args.out / 'age_report.xlsx'}")
    return 0
