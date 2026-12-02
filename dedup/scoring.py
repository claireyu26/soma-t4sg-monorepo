"""Turn signals into points, points into a 1-10 score, and write match_candidates.csv."""

from __future__ import annotations

import csv
from bisect import bisect_right
from dataclasses import dataclass, field
from pathlib import Path

from .blocking import candidate_pairs
from .config import WEIGHT_NAMES, Config
from .load import Record
from .signals import all_signals

MATCH_COLUMNS = ["record_a", "record_b", "score", "reasons"]


@dataclass
class ScoredPair:
    record_a: str
    record_b: str
    points: float
    score: int
    reasons: str
    signal_points: dict[str, float] = field(default_factory=dict)


def points_to_score(points: float, cfg: Config) -> int:
    """Score 1 below the first floor, then +1 for every floor reached (max 10)."""
    return 1 + bisect_right(cfg.point_floors, points)


def score_pair(a: Record, b: Record, cfg: Config) -> ScoredPair:
    points = 0.0
    signal_points: dict[str, float] = {}
    reasons: list[str] = []
    for sig in all_signals(a, b, cfg):
        if sig.weight:
            w = cfg.weights[sig.weight]
            points += w
            signal_points[sig.weight] = w
        if sig.reason:
            reasons.append(sig.reason)
    text = ", ".join(reasons) or "no fields to compare"
    text = text[0].upper() + text[1:]
    return ScoredPair(
        record_a=a.record_id,
        record_b=b.record_id,
        points=round(points, 2),
        score=points_to_score(points, cfg),
        reasons=text,
        signal_points=signal_points,
    )


def score_all(records: list[Record], cfg: Config) -> list[ScoredPair]:
    """Score every blocked pair (no floor applied), highest score first."""
    pairs = [score_pair(a, b, cfg) for a, b in candidate_pairs(records, cfg)]
    pairs.sort(key=lambda p: (-p.score, -p.points, p.record_a, p.record_b))
    return pairs


def write_match_candidates(pairs: list[ScoredPair], path: Path, cfg: Config) -> int:
    """Contract file: exactly record_a, record_b, score, reasons. Returns rows written."""
    path.parent.mkdir(parents=True, exist_ok=True)
    kept = [p for p in pairs if p.score >= cfg.min_score]
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(MATCH_COLUMNS)
        for p in kept:
            w.writerow([p.record_a, p.record_b, p.score, p.reasons])
    return len(kept)


def write_debug(pairs: list[ScoredPair], path: Path, cfg: Config, extra: dict[tuple[str, str], dict] | None = None) -> None:
    """Every scored pair (including those below the floor) with the points from each signal.
    For tuning only; not part of the contract."""
    path.parent.mkdir(parents=True, exist_ok=True)
    weight_cols = sorted(WEIGHT_NAMES)
    extra_cols = sorted({k for d in (extra or {}).values() for k in d})
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["record_a", "record_b", "score", "points", "in_output", *extra_cols, "reasons", *weight_cols])
        for p in pairs:
            ex = (extra or {}).get((p.record_a, p.record_b), {})
            w.writerow([
                p.record_a, p.record_b, p.score, p.points, p.score >= cfg.min_score,
                *[ex.get(c, "") for c in extra_cols],
                p.reasons,
                *[p.signal_points.get(c, "") for c in weight_cols],
            ])
