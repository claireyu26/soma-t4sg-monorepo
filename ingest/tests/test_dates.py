from datetime import date, datetime

import pytest

from ingest.rules.dates import age_on, century_for, estimate_dob, parse_dob

TODAY = date(2026, 11, 26)


def parse(value):
    return parse_dob(value, TODAY)


def test_two_digit_year_3_14_08():
    r = parse("3/14/08")
    assert r.dob == date(2008, 3, 14)
    assert r.raw == "3/14/08"
    assert r.flags == ["dob_2digit_year"]


@pytest.mark.parametrize(
    "raw",
    ["3/14/2008", "03-14-08", "03/14/2008", "2008-03-14", "March 14 2008", "March 14, 2008",
     "Mar 14 2008", "Mar. 14, 2008", "14 March 2008", "14-Mar-2008", "2008-03-14 00:00:00",
     "20080314", "39521", "3.14.2008"],
)
def test_accepted_formats(raw):
    assert parse(raw).dob == date(2008, 3, 14)


def test_excel_serial_number_and_date_cells():
    assert parse(39521).dob == date(2008, 3, 14)
    assert parse(39521.0).dob == date(2008, 3, 14)
    assert parse(datetime(2008, 3, 14)).dob == date(2008, 3, 14)
    assert parse(datetime(2008, 3, 14)).raw == "2008-03-14"


def test_us_order_assumed_when_ambiguous():
    r = parse("4/5/2009")
    assert r.dob == date(2009, 4, 5)
    assert r.flags == []


def test_day_over_12_is_read_day_first_and_flagged():
    r = parse("14/3/2008")
    assert r.dob == date(2008, 3, 14)
    assert r.flags == ["dob_day_month_swapped"]


def test_month_over_12_and_day_over_12_is_unparsed():
    r = parse("13/14/2008")
    assert r.dob is None
    assert r.flags == ["dob_unparsed"]
    assert r.raw == "13/14/2008"


@pytest.mark.parametrize("raw", ["2/30/2008", "?", "3/14", "unknown", "2008", "1-2"])
def test_unreadable_values_are_kept_raw_and_flagged(raw):
    r = parse(raw)
    assert r.dob is None and r.raw == raw and r.flags == ["dob_unparsed"]


def test_blank_is_not_flagged_here():
    for blank in (None, "", "   "):
        assert parse(blank).dob is None
        assert parse(blank).flags == []


def test_century_rule():
    assert century_for(8, TODAY) == 2008
    assert century_for(26, TODAY) == 2026
    assert century_for(27, TODAY) == 1927
    assert century_for(99, TODAY) == 1999


def test_two_digit_year_that_lands_in_1900s_is_implausible():
    r = parse("3/14/99")
    assert r.dob == date(1999, 3, 14)
    assert "dob_implausible" not in r.flags  # 27 years old: plausible
    r = parse("3/14/27")
    assert r.dob == date(1927, 3, 14)
    assert set(r.flags) == {"dob_2digit_year", "dob_implausible"}


@pytest.mark.parametrize("raw", ["3/14/2025", "1/1/1990", "12/1/2030"])
def test_sanity_check_keeps_value_but_flags(raw):
    r = parse(raw)
    assert r.dob is not None
    assert "dob_implausible" in r.flags


def test_real_10_31_birthday_is_just_a_date():
    r = parse("10/31/2008")
    assert r.dob == date(2008, 10, 31) and r.flags == []


def test_placeholder_12th_grader_fall_2025():
    assert estimate_dob(12, 2025) == date(2008, 10, 31)


def test_placeholder_kindergarten_counts_as_grade_0():
    assert estimate_dob(0, 2025) == date(2020, 10, 31)


def test_placeholder_needs_grade_and_school_year():
    assert estimate_dob(None, 2025) is None
    assert estimate_dob(9, None) is None


def test_age_on():
    assert age_on(date(2008, 11, 26), TODAY) == 18
    assert age_on(date(2008, 11, 27), TODAY) == 17
