import csv
import shutil
from pathlib import Path

import pytest
from openpyxl import load_workbook

from dedup.blocking import candidate_pairs
from dedup.cli import main, run
from dedup.config import DEFAULT_CONFIG, ConfigError, load_config
from dedup.load import InputError, read_participants
from dedup.scoring import MATCH_COLUMNS

from .helpers import DEFAULTS, records, write_csv

REPO = Path(__file__).resolve().parents[2]
SAMPLE = REPO / "samples" / "synthetic" / "dedup" / "participants_clean.csv"


# ---------------------------------------------------------------- input checks

def test_missing_column_is_an_error(tmp_path):
    cols = [c for c in DEFAULTS if c != "dob"] + ["record_id"]
    path = write_csv(tmp_path / "p.csv", [{}], columns=cols)
    with pytest.raises(InputError, match="dob"):
        read_participants(path)


def test_duplicate_record_ids_are_an_error(tmp_path):
    path = write_csv(tmp_path / "p.csv", [{}, {}])
    rows = path.read_text().splitlines()
    rows[2] = rows[2].replace("rec_000002", "rec_000001")
    path.write_text("\n".join(rows))
    with pytest.raises(InputError, match="appears twice"):
        read_participants(path)


def test_bad_values_are_tolerated(tmp_path):
    warnings = []
    recs = read_participants(
        write_csv(tmp_path / "p.csv", [{"dob": "3/14/08", "gender": "M"}]), warn=warnings.append
    )
    assert recs[0].dob is None and recs[0].gender == "Unknown"
    assert warnings


# ---------------------------------------------------------------- blocking

def test_blocking_skips_obviously_different_people(tmp_path):
    cfg = load_config()
    recs = records(
        tmp_path,
        {"last_name": "Rivera", "first_name": "Jordan", "dob": "2008-03-14"},
        {"last_name": "Rivers", "first_name": "Jordan", "dob": "2009-01-01"},  # same 'riv' prefix
        {"last_name": "Okafor", "first_name": "Maria", "dob": "2012-05-05",
         "school_name": "Lakeshore High School"},
    )
    pairs = {(a.record_id, b.record_id) for a, b in candidate_pairs(recs, cfg)}
    assert pairs == {("rec_000001", "rec_000002")}


def test_pairs_are_ordered_and_unique(tmp_path):
    cfg = load_config()
    recs = records(tmp_path, {}, {}, {})
    pairs = [(a.record_id, b.record_id) for a, b in candidate_pairs(recs, cfg)]
    assert len(pairs) == len(set(pairs)) == 3
    assert all(a < b for a, b in pairs)


# ---------------------------------------------------------------- config

def test_changing_config_needs_no_code_change(tmp_path):
    """Copy the config, change one weight and the output floor, and the results change."""
    sample = write_csv(tmp_path / "p.csv", [{}, {"dob": "", "dob_raw": ""}])
    base = run(sample, tmp_path / "a", DEFAULT_CONFIG)

    cfg_dir = tmp_path / "cfg"
    cfg_dir.mkdir()
    text = DEFAULT_CONFIG.read_text()
    text = text.replace("school_same = 1.5", "school_same = 6").replace("min_score = 3", "min_score = 10")
    (cfg_dir / "config.toml").write_text(text)
    changed = run(sample, tmp_path / "b", cfg_dir / "config.toml")

    assert base["certain"] == 0 and changed["certain"] == 1
    with (tmp_path / "b" / "match_candidates.csv").open() as f:
        assert len(list(csv.DictReader(f))) == 1


def test_bad_config_is_reported(tmp_path):
    bad = tmp_path / "config.toml"
    bad.write_text(DEFAULT_CONFIG.read_text().replace("point_floors = [-3,", "point_floors = [99,"))
    with pytest.raises(ConfigError):
        load_config(bad)


# ---------------------------------------------------------------- end to end

def test_runs_on_sample(tmp_path):
    assert main([str(SAMPLE), "--out", str(tmp_path), "--debug"]) == 0
    with (tmp_path / "match_candidates.csv").open(newline="") as f:
        reader = csv.DictReader(f)
        assert reader.fieldnames == MATCH_COLUMNS
        rows = list(reader)
    assert rows
    cfg = load_config()
    for r in rows:
        assert cfg.min_score <= int(r["score"]) <= 10
        assert r["reasons"].strip()
        assert r["record_a"] < r["record_b"]
    assert (tmp_path / "match_candidates_debug.csv").exists()

    wb = load_workbook(tmp_path / "age_report.xlsx")
    assert {"Age bands", "Athlete vs Unified Partner", "Aging out (estimated DOB)"} <= set(wb.sheetnames)


def test_runs_on_someone_elses_file(tmp_path):
    """Extra columns, different column order, BOM, blank optional fields: still works."""
    cols = ["notes", *reversed(list(DEFAULTS)), "record_id"]
    rows = [{}, {"first_name": "Jordyn"}, {"dob": "", "school_name": "", "county": "", "notes": "x"}]
    path = write_csv(tmp_path / "other.csv", rows, columns=cols)
    path.write_bytes(b"\xef\xbb\xbf" + path.read_bytes())
    assert main([str(path), "--out", str(tmp_path / "out")]) == 0


def test_missing_file_gives_clean_error(tmp_path, capsys):
    assert main([str(tmp_path / "nope.csv"), "--out", str(tmp_path)]) == 1
    assert "error" in capsys.readouterr().err
