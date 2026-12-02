from datetime import date

import pytest

from dedup.age_report import age_on, build_age_report
from dedup.config import load_config
from dedup.people import group_people

from .helpers import records


@pytest.fixture()
def cfg():
    c = load_config()
    c.age = {**c.age, "as_of": "2026-01-01", "aging_out_years": 2}
    return c


def test_age_on():
    assert age_on(date(2008, 3, 14), date(2026, 3, 13)) == 17
    assert age_on(date(2008, 3, 14), date(2026, 3, 14)) == 18


def test_chains_become_one_person(tmp_path):
    recs = records(tmp_path, {}, {}, {}, {"first_name": "Other"})
    people, method = group_people(recs, [("rec_000001", "rec_000002"), ("rec_000002", "rec_000003")])
    assert len(people) == 2
    assert "almost certain" in method


def test_person_id_used_when_present(tmp_path):
    recs = records(tmp_path, {"person_id": "per_1"}, {"person_id": "per_1"}, {"person_id": ""})
    people, method = group_people(recs, [("rec_000001", "rec_000003")])  # pairs ignored
    assert len(people) == 2
    assert "person_id" in method


def test_real_dob_beats_estimate_and_latest_role_wins(tmp_path):
    recs = records(
        tmp_path,
        {"dob": "2008-10-31", "dob_is_estimated": "true", "school_year": "2025-26", "role": "Unified Partner"},
        {"dob": "2008-03-14", "school_year": "2023-24", "role": "Athlete"},
    )
    people, _ = group_people(recs, [("rec_000001", "rec_000002")])
    (p,) = people
    assert p.dob == date(2008, 3, 14) and not p.dob_estimated
    assert p.role == "Unified Partner"


def test_report_counts_and_aging_out(tmp_path, cfg):
    recs = records(
        tmp_path,
        {"first_name": "A", "dob": "2004-06-01"},                            # 21: aging out
        {"first_name": "B", "dob": "2010-06-01", "role": "Unified Partner"},  # 15
        {"first_name": "C", "dob": "2004-10-31", "dob_is_estimated": "true"},  # estimated, aging out
        {"first_name": "D", "dob": ""},                                     # no DOB
        {"first_name": "E", "dob": "2002-01-01"},                            # 24: already past 22
    )
    people, method = group_people(recs, [])
    r = build_age_report(people, method, cfg, n_records=len(recs))
    assert r.band_counts["real"]["18-21"]["Athlete"] == 1
    assert r.band_counts["real"]["14-17"]["Unified Partner"] == 1
    assert r.band_counts["estimated"]["18-21"]["Athlete"] == 1   # kept separate
    assert sum(r.no_dob.values()) == 1
    assert [p.first_name for p, *_ in r.aging_out["real"]] == ["A"]
    assert [p.first_name for p, *_ in r.aging_out["estimated"]] == ["C"]
    assert [p.first_name for p, *_ in r.aged_out] == ["E"]
