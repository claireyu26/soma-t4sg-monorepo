"""Optional per-format configs (ingest/configs/*.toml).

Ingest works out each roster's layout by itself (see detect.py), so most formats need
no config. A config is for things a file can't tell us, matched by file name:

- which district it's from, so abbreviations like "BHS" map to the right school
- a school / event / role that applies to the whole file
- codes only this format uses (value_maps), "LAST FIRST" names with no comma
- forcing a column or header row if detection ever gets one wrong
"""

from __future__ import annotations

import fnmatch
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .contract import GENDERS, ROLES
from .detect import FIELDS
from .rules.categories import clean_role, norm_token
from .rules.text import squash

DEFAULT_KEYS = ("event", "school", "role")
VALUE_MAP_FIELDS = ("gender", "role", "grade")
TOP_LEVEL_KEYS = {"name", "description", "district", "match", "read", "columns", "defaults", "options", "value_maps"}


class ConfigError(ValueError):
    pass


@dataclass
class FormatConfig:
    name: str
    path: Path
    description: str = ""
    district: str = ""
    file_patterns: list[str] = field(default_factory=list)
    sheet: str | None = None
    header_row: int | None = None  # 1-based; None = find it automatically
    columns: dict[str, list[str]] = field(default_factory=dict)  # field -> header text(s) to force
    defaults: dict[str, str] = field(default_factory=dict)
    name_order: str = "first_last"
    dob_1031_is_placeholder: bool = False
    value_maps: dict[str, dict[str, str]] = field(default_factory=dict)


def _err(path: Path, msg: str) -> ConfigError:
    return ConfigError(f"{path.name}: {msg}")


def _str_list(value: Any, path: Path, where: str) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list) or not value or not all(isinstance(v, str) and v.strip() for v in value):
        raise _err(path, f"{where} must be a text value or a list of them")
    return value


def load_config(path: Path) -> FormatConfig:
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as e:
        raise _err(path, f"not valid TOML ({e})") from e

    unknown = set(data) - TOP_LEVEL_KEYS
    if unknown:
        raise _err(path, f"unknown setting(s) {sorted(unknown)}; allowed: {sorted(TOP_LEVEL_KEYS)}")
    cfg = FormatConfig(
        name=str(data.get("name") or path.stem),
        path=path,
        description=str(data.get("description", "")),
        district=squash(str(data.get("district", ""))),
    )

    match = data.get("match", {})
    if set(match) - {"file_patterns"}:
        raise _err(path, f"[match] only supports file_patterns, got {sorted(match)}")
    if "file_patterns" not in match:
        raise _err(path, "[match] file_patterns is required (which file names this config is for)")
    cfg.file_patterns = _str_list(match["file_patterns"], path, "[match] file_patterns")

    read = data.get("read", {})
    if set(read) - {"sheet", "header_row"}:
        raise _err(path, f"[read] supports sheet and header_row, got {sorted(read)}")
    cfg.sheet = read.get("sheet") or None
    if "header_row" in read:
        if not isinstance(read["header_row"], int) or read["header_row"] < 0:
            raise _err(path, "[read] header_row must be a row number (1 = first row) or 0 for auto")
        cfg.header_row = read["header_row"] or None

    columns = data.get("columns", {})
    bad = set(columns) - set(FIELDS)
    if bad:
        raise _err(path, f"[columns] unknown field(s) {sorted(bad)}; allowed: {list(FIELDS)}")
    cfg.columns = {f: _str_list(v, path, f"[columns] {f}") for f, v in columns.items()}

    defaults = data.get("defaults", {})
    bad = set(defaults) - set(DEFAULT_KEYS)
    if bad:
        raise _err(path, f"[defaults] unknown key(s) {sorted(bad)}; allowed: {list(DEFAULT_KEYS)}")
    cfg.defaults = {k: squash(str(v)) for k, v in defaults.items() if squash(str(v))}

    options = data.get("options", {})
    bad = set(options) - {"name_order", "dob_1031_is_placeholder"}
    if bad:
        raise _err(path, f"[options] unknown key(s) {sorted(bad)}")
    cfg.name_order = options.get("name_order", "first_last")
    if cfg.name_order not in ("first_last", "last_first"):
        raise _err(path, "[options] name_order must be 'first_last' or 'last_first'")
    cfg.dob_1031_is_placeholder = bool(options.get("dob_1031_is_placeholder", False))

    maps = data.get("value_maps", {})
    bad = set(maps) - set(VALUE_MAP_FIELDS)
    if bad:
        raise _err(path, f"[value_maps] only supports {list(VALUE_MAP_FIELDS)}, got {sorted(bad)}")
    allowed = {"gender": GENDERS, "role": ROLES}
    for fld, mapping in maps.items():
        out: dict[str, str] = {}
        for raw, target in mapping.items():
            if fld in allowed and target not in allowed[fld]:
                raise _err(path, f"[value_maps.{fld}] '{raw}' -> '{target}' isn't one of {allowed[fld]}")
            out[norm_token(raw) if fld in allowed else squash(raw).casefold()] = target
        cfg.value_maps[fld] = out

    if "role" in cfg.defaults:
        role, flags = clean_role(cfg.defaults["role"], cfg.value_maps.get("role"))
        if role == "Unknown" or flags:
            raise _err(path, f"[defaults] role '{cfg.defaults['role']}' must be Athlete or Unified Partner")
    return cfg


def load_configs(directory: Path) -> list[FormatConfig]:
    """Every config in the folder. An empty or missing folder is fine: configs are optional."""
    if not directory.is_dir():
        return []
    configs = [load_config(p) for p in sorted(directory.glob("*.toml"))]
    seen: dict[str, Path] = {}
    for cfg in configs:
        if cfg.name in seen:
            raise ConfigError(f"Two configs are both named '{cfg.name}': {seen[cfg.name].name}, {cfg.path.name}")
        seen[cfg.name] = cfg.path
    return configs


def match_by_file_name(file_name: str, configs: list[FormatConfig]) -> FormatConfig | None:
    """The config whose file_patterns match this file name, if any (case-insensitive)."""
    lower = file_name.lower()
    hits = [c for c in configs if any(fnmatch.fnmatch(lower, p.lower()) for p in c.file_patterns)]
    if len(hits) > 1:
        raise ConfigError(
            f"File name matches more than one config ({', '.join(c.name for c in hits)}). "
            "Make their file_patterns more specific."
        )
    return hits[0] if hits else None
