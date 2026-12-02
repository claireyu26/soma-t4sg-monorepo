import pytest

from dedup.config import load_config
from dedup.scoring import points_to_score, score_pair
from dedup.signals import dob_signal, name_match

from .helpers import records


@pytest.fixture(scope="module")
def cfg():
    return load_config()


def pair(tmp_path, cfg, a: dict, b: dict):
    ra, rb = records(tmp_path, a, b)
    return score_pair(ra, rb, cfg)


# ---------------------------------------------------------------- names

@pytest.mark.parametrize("a,b,first,kind", [
    ("rivera", "rivera", False, "exact"),
    ("rivera", "rivrea", False, "typo"),       # transposed letters
    ("rivera", "rivra", False, "typo"),        # dropped letter
    ("michael", "mike", True, "nickname"),
    ("kate", "catherine", True, "nickname"),
    ("j", "jordan", True, "initial"),
    ("smith jones", "jones", False, "partial"),  # hyphenated last name (normalized)
    ("jordan", "maria", True, "different"),
    ("", "jordan", True, "missing"),
])
def test_name_match(cfg, a, b, first, kind):
    assert name_match(a, b, cfg, first=first)[0] == kind


def test_short_names_are_not_typos(cfg):
    # "Al" vs "Ed": one-letter edit on very short names is not trusted as a typo
    assert name_match("al", "el", cfg, first=True)[0] != "typo"


# ---------------------------------------------------------------- DOB

def test_dob_swapped_and_one_digit(tmp_path, cfg):
    a, b, c = records(tmp_path, {"dob": "2008-03-04"}, {"dob": "2008-04-03"}, {"dob": "2008-03-05"})
    assert dob_signal(a, b, cfg).weight == "dob_swapped"
    assert dob_signal(a, c, cfg).weight == "dob_one_digit"


def test_estimated_dob_is_weak_evidence(tmp_path, cfg):
    real = {"dob": "2008-03-14"}
    est_same_year = {"dob": "2008-10-31", "dob_is_estimated": "true"}
    est_far = {"dob": "2003-10-31", "dob_is_estimated": "true"}
    a, b, c = records(tmp_path, real, est_same_year, est_far)
    support = cfg.weights[dob_signal(a, b, cfg).weight]
    against = cfg.weights[dob_signal(a, c, cfg).weight]
    assert 0 < support < cfg.weights["dob_exact"]
    assert against > cfg.weights["dob_different"]  # never counts strongly against
    assert "estimated" in dob_signal(a, b, cfg).reason


# ---------------------------------------------------------------- whole pairs

def test_identical_records_score_10(tmp_path, cfg):
    p = pair(tmp_path, cfg, {}, {"school_year": "2024-25"})
    assert p.score == 10
    assert "same first and last name" in p.reasons.lower()


def test_typo_with_everything_else_matching_still_scores_high(tmp_path, cfg):
    p = pair(tmp_path, cfg, {}, {"last_name": "Rivrea", "dob": "2008-03-15"})
    assert p.score >= cfg.certain


def test_twins_stay_below_certain(tmp_path, cfg):
    # Same last name, DOB and school but a clearly different first name: never "almost certain".
    boy_girl = pair(tmp_path, cfg, {"first_name": "Jordan"}, {"first_name": "Maria", "gender": "Female"})
    brothers = pair(tmp_path, cfg, {"first_name": "Jordan"}, {"first_name": "Marcus"})
    assert brothers.score < cfg.certain
    assert boy_girl.score < brothers.score


def test_same_name_missing_dob_goes_to_review(tmp_path, cfg):
    p = pair(tmp_path, cfg, {}, {"dob": "", "dob_raw": ""})
    assert cfg.review <= p.score < cfg.certain
    assert "missing" in p.reasons


def test_same_last_name_only_is_unlikely(tmp_path, cfg):
    p = pair(tmp_path, cfg, {}, {"first_name": "Maria", "dob": "2012-07-01", "county": "Bristol",
                                 "school_name": "Lakeshore High School", "gender": "Female"})
    assert p.score < cfg.min_score


def test_student_id(tmp_path, cfg):
    same = pair(tmp_path, cfg, {"student_id": "104233"}, {"student_id": "00104233", "first_name": "J"})
    assert "same student id" in same.reasons.lower()
    diff = pair(tmp_path, cfg, {"student_id": "104233"}, {"student_id": "555555"})
    assert diff.score < pair(tmp_path, cfg, {}, {}).score
    assert "different student ids" in diff.reasons.lower()


def test_every_score_is_1_to_10_with_reasons(tmp_path, cfg):
    variants = [{}, {"first_name": "X"}, {"dob": ""}, {"school_name": "", "county": ""},
                {"last_name": "Zzz", "first_name": "Q", "dob": "1990-01-01", "county": "Bristol"}]
    recs = records(tmp_path, *variants)
    for i in range(len(recs)):
        for j in range(i + 1, len(recs)):
            p = score_pair(recs[i], recs[j], cfg)
            assert 1 <= p.score <= 10
            assert p.reasons and p.reasons[0].isupper()


def test_points_to_score_bounds(cfg):
    assert points_to_score(-100, cfg) == 1
    assert points_to_score(100, cfg) == 10
    assert points_to_score(cfg.point_floors[0], cfg) == 2
