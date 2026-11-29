"""Grade, gender, role, school and school-year rules."""

from pathlib import Path

import pytest

from ingest.rules.categories import clean_gender, clean_role
from ingest.rules.grades import clean_grade
from ingest.rules.school_year import fall_year, parse_school_year
from ingest.rules.schools import AliasTableError, School, SchoolAliases, clean_school

# --- grade -------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, grade, number",
    [
        ("K", "K", 0), ("Kindergarten", "K", 0), ("kg", "K", 0),
        ("9th", "9", 9), ("Grade 9", "9", 9), ("9", "9", 9), ("09", "9", 9), (9, "9", 9),
        (9.0, "9", 9), ("10th Grade", "10", 10), ("Gr. 11", "11", 11), ("1st", "1", 1),
        ("Freshman", "9", 9), ("Senior", "12", 12), ("Pre-K", "PK", -1),
    ],
)
def test_grade_normalization(raw, grade, number):
    r = clean_grade(raw)
    assert (r.grade, r.number, r.flags) == (grade, number, [])


@pytest.mark.parametrize("raw", ["12+", "12 +", "12+ (transition)", "Grade 12+"])
def test_12_plus_kept_and_flagged(raw):
    r = clean_grade(raw)
    assert (r.grade, r.number, r.flags) == ("12+", None, ["grade_12plus"])


@pytest.mark.parametrize("raw", ["Post Grad", "Transition", "18-22"])
def test_post_12th_values_kept_as_written_and_treated_like_12_plus(raw):
    r = clean_grade(raw)
    assert (r.grade, r.number, r.flags) == (raw, None, ["grade_12plus"])


@pytest.mark.parametrize("raw", ["13", "14", "SP", "Ungraded"])
def test_unrecognized_grade_kept_as_written(raw):
    r = clean_grade(raw)
    assert (r.grade, r.number, r.flags) == (raw, None, ["grade_unrecognized"])


def test_grade_value_map_from_config():
    r = clean_grade("Post-grad", {"post-grad": "12+"})
    assert r.grade == "12+"


def test_blank_grade():
    assert clean_grade(None).grade == "" and clean_grade(None).flags == []


# --- gender ------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [("M", "Male"), ("male", "Male"), ("Boy", "Male"), ("F", "Female"), (" Female ", "Female"),
     ("girl", "Female"), ("", "Unknown"), (None, "Unknown"), ("N/A", "Unknown"), ("?", "Unknown"),
     ("Prefer not to say", "Unknown")],
)
def test_gender_mapping(raw, expected):
    assert clean_gender(raw) == (expected, [])


@pytest.mark.parametrize("raw", ["Non-binary", "NB", "X", "Femal"])
def test_other_gender_values_are_flagged(raw):
    assert clean_gender(raw) == ("Other", ["gender_other"])


# --- role --------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [("Athlete", "Athlete"), ("ATH", "Athlete"), ("A", "Athlete"), ("SO Athlete", "Athlete"),
     ("Unified Partner", "Unified Partner"), ("Partner", "Unified Partner"), ("UP", "Unified Partner"),
     ("U.P.", "Unified Partner"), ("Peer", "Unified Partner"), ("P", "Unified Partner"),
     ("unified Partner", "Unified Partner"), ("", "Unknown"), (None, "Unknown")],
)
def test_role_mapping(raw, expected):
    assert clean_role(raw) == (expected, [])


def test_unified_alone_is_ambiguous():
    assert clean_role("Unified") == ("Unified Partner", ["role_ambiguous"])


def test_unrecognized_role_is_unknown_and_flagged():
    assert clean_role("Coach") == ("Unknown", ["role_unrecognized"])


def test_role_value_map_and_file_default():
    assert clean_role("S", {"s": "Athlete"}) == ("Athlete", [])
    assert clean_role("", default="Athlete") == ("Athlete", ["role_from_file"])
    assert clean_role("UP", default="Athlete") == ("Unified Partner", [])


# --- school ------------------------------------------------------------------


@pytest.fixture
def aliases():
    t = SchoolAliases()
    t.add("BHS", School("Bellingham High School", "Norfolk"))
    t.add("Bellingham High School", School("Bellingham High School", "Norfolk"))
    return t


@pytest.mark.parametrize("raw", ["BHS", "bhs", "B.H.S.", " BHS ", "Bellingham High School", "BELLINGHAM HIGH SCHOOL."])
def test_school_alias_lookup(aliases, raw):
    r = clean_school(raw, aliases)
    assert (r.school_name, r.county, r.flags) == ("Bellingham High School", "Norfolk", [])
    assert r.school_raw == raw


def test_unknown_school_is_left_and_flagged(aliases):
    r = clean_school("KMA", aliases)
    assert (r.school_name, r.school_raw, r.county) == ("", "KMA", "")
    assert r.flags == ["school_unmapped"]
    assert r.unmapped_value == "KMA"


def test_blank_school_filled_from_file(aliases):
    r = clean_school(None, aliases, file_default="BHS")
    assert (r.school_name, r.school_raw, r.county) == ("Bellingham High School", "", "Norfolk")
    assert r.flags == ["school_from_file"]


def test_blank_school_without_file_default_is_missing(aliases):
    r = clean_school("  ", aliases)
    assert (r.school_name, r.flags) == ("", ["school_missing"])


def test_file_default_not_in_table(aliases):
    r = clean_school("", aliases, file_default="Unknown Academy")
    assert r.flags == ["school_from_file", "school_unmapped"]


def test_alias_table_loads_and_rejects_conflicts(tmp_path: Path):
    good = tmp_path / "good.csv"
    good.write_text("raw_value,school_name,county,notes\nBHS,Bellingham High School,Norfolk,x\n", encoding="utf-8")
    t = SchoolAliases.load(good)
    assert t.lookup("Bellingham High School") == School("Bellingham High School", "Norfolk")  # self-alias

    bad = tmp_path / "bad.csv"
    bad.write_text(
        "raw_value,school_name,county\nBHS,Bellingham High School,Norfolk\nBHS,Brockton High School,Plymouth\n",
        encoding="utf-8",
    )
    with pytest.raises(AliasTableError, match="already maps"):
        SchoolAliases.load(bad)

    missing_col = tmp_path / "missing.csv"
    missing_col.write_text("raw,school\nBHS,Bellingham\n", encoding="utf-8")
    with pytest.raises(AliasTableError, match="missing column"):
        SchoolAliases.load(missing_col)


def test_abbreviations_can_be_limited_to_a_district(tmp_path: Path):
    path = tmp_path / "aliases.csv"
    path.write_text(
        "raw_value,school_name,county,district\n"
        "BHS,Bellingham High School,Norfolk,Bellingham\n"
        "BHS,Brockton High School,Plymouth,Brockton\n"
        "North,North Middle School,Plymouth,Brockton\n"
        "North,North Middle School,Essex,Andover\n",
        encoding="utf-8",
    )
    t = SchoolAliases.load(path)
    assert clean_school("BHS", t, district="Bellingham").school_name == "Bellingham High School"
    assert clean_school("B.H.S.", t, district="Brockton").school_name == "Brockton High School"
    assert clean_school("BHS", t).flags == ["school_unmapped"]  # no district: don't guess
    assert t.lookup("Brockton High School") == School("Brockton High School", "Plymouth")  # full names work anywhere
    assert t.lookup("North Middle School") is None  # same name in two districts: needs the district
    assert t.lookup("North Middle School", "Andover").county == "Essex"


def test_shipped_alias_table_loads():
    from ingest.pipeline import DEFAULT_ALIASES

    assert len(SchoolAliases.load(DEFAULT_ALIASES)) > 0


# --- school year -------------------------------------------------------------


def test_school_year_from_a_date():
    from datetime import date

    from ingest.rules.school_year import school_year_for_date

    assert school_year_for_date(date(2026, 5, 28)) == "2025-26"
    assert school_year_for_date(date(2025, 9, 2)) == "2025-26"
    assert school_year_for_date(date(2025, 7, 31)) == "2024-25"


@pytest.mark.parametrize(
    "raw, expected",
    [("2025-26", "2025-26"), ("2025-2026", "2025-26"), ("2025/26", "2025-26"), ("25-26", "2025-26"),
     ("Fall 2025", "2025-26"), ("Spring 2026", "2025-26"), ("2025", None), ("soon", None), ("2025-27", None)],
)
def test_school_year_values(raw, expected):
    assert parse_school_year(raw) == expected


@pytest.mark.parametrize(
    "name, expected",
    [("bellingham_unified_2025-26.xlsx", "2025-26"), ("Roster 2025-2026.xlsx", "2025-26"),
     ("boston_special_games_fall_2025.csv", "2025-26"), ("roster.xlsx", None),
     ("special_games_2025.csv", None)],
)
def test_school_year_from_file_name(name, expected):
    assert parse_school_year(name, whole_value=False) == expected


def test_fall_year():
    assert fall_year("2025-26") == 2025
    assert fall_year("") is None
