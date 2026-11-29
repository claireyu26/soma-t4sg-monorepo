"""Blocking: only compare pairs of records that share at least one block key."""

from __future__ import annotations

from collections import defaultdict
from itertools import combinations

from .config import Config
from .load import Record


def block_keys(rec: Record, cfg: Config) -> list[str]:
    keys = []
    for kind in cfg.block_keys:
        if kind == "birth_year" and rec.birth_year:
            keys.append(f"by:{rec.birth_year}")
        elif kind == "last_name_prefix" and rec.last:
            prefix = rec.last.replace(" ", "")[: cfg.last_name_prefix_length]
            keys.append(f"ln:{prefix}")
        elif kind == "student_id" and rec.student_id:
            keys.append(f"id:{rec.student_id}")
        elif kind == "school_first_initial" and rec.school and rec.first:
            keys.append(f"sf:{rec.school}|{rec.first[0]}")
    return keys


def candidate_pairs(records: list[Record], cfg: Config) -> list[tuple[Record, Record]]:
    """Every pair sharing a block key, once each, as (a, b) with a.record_id < b.record_id."""
    blocks: dict[str, list[int]] = defaultdict(list)
    for idx, rec in enumerate(records):
        for key in block_keys(rec, cfg):
            blocks[key].append(idx)

    seen: set[tuple[int, int]] = set()
    for members in blocks.values():
        for i, j in combinations(members, 2):
            seen.add((i, j) if i < j else (j, i))

    pairs = []
    for i, j in seen:
        a, b = records[i], records[j]
        if b.record_id < a.record_id:
            a, b = b, a
        pairs.append((a, b))
    pairs.sort(key=lambda p: (p[0].record_id, p[1].record_id))
    return pairs
