"""Load and check dedup/config.toml (plus the nickname and feeder lists next to it)."""

from __future__ import annotations

import csv
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

DEDUP_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG = DEDUP_DIR / "config.toml"
DEFAULT_NICKNAMES = DEDUP_DIR / "nicknames.csv"
DEFAULT_FEEDERS = DEDUP_DIR / "feeders.csv"

BLOCK_KEYS = {"birth_year", "last_name_prefix", "student_id", "school_first_initial"}

WEIGHT_NAMES = {
    "student_id_same", "student_id_conflict",
    "last_name_exact", "last_name_typo", "last_name_similar", "last_name_different",
    "first_name_exact", "first_name_typo", "first_name_nickname", "first_name_similar",
    "first_name_initial", "first_name_different",
    "names_swapped",
    "dob_exact", "dob_swapped", "dob_one_digit", "dob_different",
    "dob_estimated_consistent", "dob_estimated_conflict",
    "school_same", "school_feeder", "school_same_county", "school_different_county",
    "gender_same", "gender_different",
}


class ConfigError(ValueError):
    pass


@dataclass
class Config:
    raw: dict
    weights: dict[str, float]
    point_floors: list[float]
    min_score: int
    certain: int
    review: int
    block_keys: list[str]
    last_name_prefix_length: int
    name_similar: float
    typo_min_length: int
    estimated_year_tolerance: int
    age: dict
    evaluation: dict
    nicknames: dict[str, set[int]] = field(default_factory=dict)
    feeders: set[frozenset[str]] = field(default_factory=set)


def load_config(
    path: Path | str = DEFAULT_CONFIG,
    nicknames_path: Path | str | None = None,
    feeders_path: Path | str | None = None,
) -> Config:
    path = Path(path)
    with path.open("rb") as f:
        raw = tomllib.load(f)

    try:
        weights = {k: float(v) for k, v in raw["weights"].items()}
        missing = WEIGHT_NAMES - weights.keys()
        if missing:
            raise ConfigError(f"[weights] is missing: {sorted(missing)}")
        unknown = weights.keys() - WEIGHT_NAMES
        if unknown:
            raise ConfigError(f"[weights] has unknown names: {sorted(unknown)}")

        floors = [float(x) for x in raw["score"]["point_floors"]]
        if len(floors) != 9 or floors != sorted(floors):
            raise ConfigError("[score].point_floors must be 9 numbers in increasing order")

        block_keys = list(raw["blocking"]["keys"])
        bad = set(block_keys) - BLOCK_KEYS
        if bad or not block_keys:
            raise ConfigError(f"[blocking].keys must be some of {sorted(BLOCK_KEYS)}")

        certain, review = int(raw["bands"]["certain"]), int(raw["bands"]["review"])
        min_score = int(raw["output"]["min_score"])
        for name, v in (("certain", certain), ("review", review), ("min_score", min_score)):
            if not 1 <= v <= 10:
                raise ConfigError(f"{name} must be between 1 and 10")

        cfg = Config(
            raw=raw,
            weights=weights,
            point_floors=floors,
            min_score=min_score,
            certain=certain,
            review=review,
            block_keys=block_keys,
            last_name_prefix_length=int(raw["blocking"]["last_name_prefix_length"]),
            name_similar=float(raw["similarity"]["name_similar"]),
            typo_min_length=int(raw["similarity"]["typo_min_length"]),
            estimated_year_tolerance=int(raw["similarity"]["estimated_year_tolerance"]),
            age=raw["age"],
            evaluation=raw["evaluation"],
        )
    except KeyError as e:
        raise ConfigError(f"{path.name} is missing setting {e}") from None

    # Nickname and feeder lists sit next to the config file unless given explicitly.
    nick_path = Path(nicknames_path) if nicknames_path else path.parent / "nicknames.csv"
    feed_path = Path(feeders_path) if feeders_path else path.parent / "feeders.csv"
    if not nick_path.exists():
        nick_path = DEFAULT_NICKNAMES
    if not feed_path.exists():
        feed_path = DEFAULT_FEEDERS
    cfg.nicknames = load_nicknames(nick_path)
    cfg.feeders = load_feeders(feed_path)
    return cfg


def load_nicknames(path: Path) -> dict[str, set[int]]:
    """Map each name to the ids of the nickname groups it belongs to.

    Two first names are nicknames of each other when they share a group, so
    "kate" matches both "katherine" and "catherine" without those two matching.
    """
    from .normalize import norm_name

    groups: dict[str, set[int]] = {}
    with path.open(newline="", encoding="utf-8") as f:
        for gid, row in enumerate(csv.DictReader(f)):
            names = [row["name"], *row["nicknames"].split(";")]
            for n in names:
                n = norm_name(n)
                if n:
                    groups.setdefault(n, set()).add(gid)
    return groups


def load_feeders(path: Path) -> set[frozenset[str]]:
    from .normalize import norm_text

    pairs: set[frozenset[str]] = set()
    with path.open(newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            a, b = norm_text(row.get("from_school", "")), norm_text(row.get("to_school", ""))
            if a and b:
                pairs.add(frozenset((a, b)))
    return pairs
