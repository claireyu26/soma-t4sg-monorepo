"""Check dedup against an answer key at several score cutoffs.

    python -m dedup.evaluate samples/synthetic/dedup/participants_clean.csv \
        samples/synthetic/dedup/answer_key.csv --out samples/synthetic/dedup/evaluation/

The answer key (record_id, true_person_id, scenario) is only used here, to grade
the results. The scoring itself never sees it.
"""

from __future__ import annotations

import argparse
import csv
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from .config import DEFAULT_CONFIG, load_config
from .load import read_participants
from .scoring import ScoredPair, score_all, write_debug


LOOKALIKES = ("twin", "common_name", "sibling", "same_name_same_year", "same_name_same_school")


def read_answer_key(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    person, scenario = {}, {}
    with path.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            person[row["record_id"]] = row["true_person_id"]
            scenario[row["record_id"]] = row.get("scenario", "")
    return person, scenario


def true_pairs(person: dict[str, str]) -> set[tuple[str, str]]:
    groups: dict[str, list[str]] = defaultdict(list)
    for rid, pid in person.items():
        groups[pid].append(rid)
    out = set()
    for rids in groups.values():
        for a, b in combinations(sorted(rids), 2):
            out.add((a, b))
    return out


def pair_scenario(a: str, b: str, scenario: dict[str, str]) -> str:
    sa, sb = scenario.get(a, ""), scenario.get(b, "")
    for s in (sa, sb):
        if s and s != "original":
            return s
    return sa or sb or "original"


def evaluate(pairs: list[ScoredPair], person: dict[str, str], scenario: dict[str, str], cutoffs: list[int]) -> dict:
    truth = true_pairs(person)
    scored = {(p.record_a, p.record_b): p for p in pairs}
    blocked_true = truth & scored.keys()

    rows = []
    for c in cutoffs:
        predicted = {k for k, p in scored.items() if p.score >= c}
        tp = len(predicted & truth)
        fp = len(predicted - truth)
        fn = len(truth - predicted)
        rows.append({
            "cutoff": c,
            "flagged": len(predicted),
            "true_found": tp,
            "false_alarms": fp,
            "missed": fn,
            "recall": tp / len(truth) if truth else 1.0,
            "precision": tp / len(predicted) if predicted else 1.0,
        })

    # Score spread for true duplicates by scenario, and for look-alike pairs.
    dup_scores: dict[str, list[int]] = defaultdict(list)
    for a, b in truth:
        p = scored.get((a, b))
        dup_scores[pair_scenario(a, b, scenario)].append(p.score if p else 0)
    lookalike_scores: dict[str, list[int]] = defaultdict(list)
    for (a, b), p in scored.items():
        if (a, b) in truth:
            continue
        s = pair_scenario(a, b, scenario)
        if s in LOOKALIKES and scenario.get(a) == scenario.get(b):
            lookalike_scores[s].append(p.score)

    return {
        "n_records": len(person),
        "n_true_pairs": len(truth),
        "n_compared": len(scored),
        "blocking_recall": len(blocked_true) / len(truth) if truth else 1.0,
        "rows": rows,
        "dup_scores": dup_scores,
        "lookalike_scores": lookalike_scores,
        "score_histogram": {
            "true": Counter(p.score for k, p in scored.items() if k in truth),
            "false": Counter(p.score for k, p in scored.items() if k not in truth),
        },
    }


def recommend(result: dict, pairs: list[ScoredPair], person: dict[str, str], cfg) -> tuple[int, int]:
    """Recommended (certain, review) cutoffs.

    certain: walk down from 10 while each score level on its own is at least
             certain_min_precision correct (so one-click merges stay safe).
    review:  the highest score that still catches review_min_recall of true duplicates,
             kept below `certain` so the review band is never empty.
    """
    truth = true_pairs(person)
    min_prec = float(cfg.evaluation["certain_min_precision"])
    min_rec = float(cfg.evaluation["review_min_recall"])
    certain = 10
    for c in range(10, 0, -1):
        level = [p for p in pairs if p.score == c]
        prec = sum((p.record_a, p.record_b) in truth for p in level) / len(level) if level else 1.0
        if prec >= min_prec:
            certain = c
        else:
            break
    review = 1
    for c in range(10, 0, -1):
        tp = sum(1 for p in pairs if p.score >= c and (p.record_a, p.record_b) in truth)
        if truth and tp / len(truth) >= min_rec:
            review = c
            break
    certain = max(certain, 2)
    return certain, min(review, certain - 1)


def _band(lo: int, hi: int) -> str:
    return str(lo) if lo == hi else f"{lo}-{hi}"


def _spread(scores: list[int]) -> str:
    c = Counter(scores)
    return ", ".join(f"{s}:{c[s]}" for s in sorted(c, reverse=True))


def to_markdown(result: dict, rec: tuple[int, int], cfg) -> str:
    lines = [
        f"Records: {result['n_records']}, true duplicate pairs: {result['n_true_pairs']}, "
        f"pairs compared after blocking: {result['n_compared']} "
        f"(blocking keeps {result['blocking_recall']:.0%} of true pairs).",
        "",
        "| Cutoff (score >=) | Pairs flagged | True duplicates found | False alarms | Missed | Recall | Precision |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in result["rows"]:
        lines.append(
            f"| {r['cutoff']} | {r['flagged']} | {r['true_found']} | {r['false_alarms']} | {r['missed']} "
            f"| {r['recall']:.1%} | {r['precision']:.1%} |"
        )
    lines += [
        "",
        "Recall = of the true duplicates, how many we caught. Precision = of the pairs we flagged, how many were right.",
        "",
        f"**Cutoffs this data supports:** {rec[0]}-10 = almost certain (one-click merge), "
        f"{_band(rec[1], rec[0] - 1)} = review queue, below {rec[1]} = hidden. "
        f"(Rules: 'certain' starts at the lowest score where every level up to 10 is at least "
        f"{float(cfg.evaluation['certain_min_precision']):.0%} correct; 'review' is the highest score that still "
        f"catches {float(cfg.evaluation['review_min_recall']):.0%} of true duplicates.)",
        "",
        "Scores given to planted duplicates, by type (score:count, 0 = never compared):",
        "",
        "| Duplicate type | Pairs | Scores |",
        "| --- | --- | --- |",
    ]
    for s, scores in sorted(result["dup_scores"].items()):
        lines.append(f"| {s} | {len(scores)} | {_spread(scores)} |")
    lines += [
        "",
        "Scores given to planted look-alikes (different people), by type:",
        "",
        "| Look-alike type | Pairs | Scores |",
        "| --- | --- | --- |",
    ]
    for s, scores in sorted(result["lookalike_scores"].items()):
        lines.append(f"| {s} | {len(scores)} | {_spread(scores)} |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m dedup.evaluate", description=__doc__.split("\n\n")[0])
    ap.add_argument("participants", type=Path)
    ap.add_argument("answer_key", type=Path)
    ap.add_argument("--out", type=Path, required=True, help="folder for evaluation.md + scored_pairs_debug.csv")
    ap.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    args = ap.parse_args(argv)

    cfg = load_config(args.config)
    records = read_participants(args.participants)
    pairs = score_all(records, cfg)
    person, scenario = read_answer_key(args.answer_key)

    result = evaluate(pairs, person, scenario, [int(c) for c in cfg.evaluation["cutoffs"]])
    rec = recommend(result, pairs, person, cfg)
    md = to_markdown(result, rec, cfg)

    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "evaluation.md").write_text("# Dedup evaluation (synthetic data)\n\n" + md, encoding="utf-8")
    truth = true_pairs(person)
    extra = {
        (p.record_a, p.record_b): {
            "truly_same": (p.record_a, p.record_b) in truth,
            "scenario": pair_scenario(p.record_a, p.record_b, scenario),
        }
        for p in pairs
    }
    # Keep the debug file small: pairs that reach the output, plus every true duplicate.
    useful = [p for p in pairs if p.score >= cfg.min_score or (p.record_a, p.record_b) in truth]
    write_debug(useful, args.out / "scored_pairs_debug.csv", cfg, extra)
    print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
