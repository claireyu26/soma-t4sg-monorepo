"""Finding the roster table and recognizing columns without any per-format setup.
Headers and layouts here are the ones in the example rosters SOMA sent."""

from datetime import date, datetime

import pytest

from ingest.detect import classify_header, detect_layout, infer_from_values, read_sheet_info, tab_matches_school

TODAY = date(2026, 11, 26)


@pytest.mark.parametrize(
    "header, field",
    [
        ("Name", "full_name"), ("Student Name", "full_name"), ("STUDENT NAME", "full_name"),
        ("Athlete Name", "full_name"), ("LAST NAME, FIRST NAME", "full_name"), ("Name (Last, First)", "full_name"),
        ("Student First Name", "first_name"), ("Student First", "first_name"), ("First", "first_name"),
        ("Participant First Name", "first_name"), ("Student Last Name", "last_name"), ("Surname", "last_name"),
        ("DOB", "dob"), ("D.O.B", "dob"), ("D.O.B.", "dob"), ("Date of Birth (MM/DD/YY)", "dob"),
        ("Date of Birth (if known)", "dob"), ("Birthdate", "dob"), ("Birthday", "dob"),
        ("Grade", "grade"), ("GR", "grade"), ("Gr.", "grade"), ("Grade Level", "grade"),
        ("Gender", "gender"), ("Sex", "gender"), ("M/F", "gender"),
        ("Athlete or Partner", "role"), ("Athlete/Partner", "role"), ("ATH/UP", "role"),
        ("Role (Athlete or Unified Partner)", "role"),
        ("School", "school"), ("School ", "school"), ("School Name", "school"), ("SCHOOL", "school"),
        ("Student ID", "student_id"), ("STUDENT ID #", "student_id"), ("SASID", "student_id"),
        ("Sport", "event"), ("Event", "event"), ("School Year (e.g. 2025-26)", "school_year"),
    ],
)
def test_header_spellings(header, field):
    assert classify_header(header)[0] == field


@pytest.mark.parametrize(
    "header",
    ["Classroom Teacher Name (First, Last)", "Teacher", "Participate in Class", "Participate in Unified Game Day",
     "Parent/Guardian Phone", "Emergency Contact", "T-Shirt Size", "Email Address", "Timestamp", "HOMEROOM",
     "NOTES", "Medical Form on File", "Age", "#", "", None],
)
def test_columns_we_never_keep(header):
    assert classify_header(header) is None


def test_ucs_form_layout_with_boxes_above_the_header():
    rows = [
        ["Unified Champion Schools - Unified Sports Component"],
        ["Required Rosters DUE 3/16/26"],
        ["All fields are required on this roster document"],
        ["School Name: ", "Lakeview Middle School"],
        ["Unified Sport Program:", "Unified PE", None, "(e.g. Young Athletes, Unified Track and Field, Unified PE etc)"],
        ["Estimated length of program at your school:", "6 weeks"],
        ["Game Day Lead for the school - name and email:", None, "Pat Lee; lee@example.org"],
        ["Game Day Lead phone number:", "508-555-0100"],
        [],
        ["Classroom Teacher Name (First, Last)", "Student First Name", "Student Last Name", "Gender",
         "Athlete or Partner", "Grade", "Date of Birth (MM/DD/YY)", "Participate in Class", "Participate in Unified Game Day"],
        ["Pat Lee", "Ava", "Stone", None, "Athlete", 7.0, datetime(2013, 3, 20), "yes", "yes"],
    ]
    layout = detect_layout(rows, TODAY)
    assert layout.header_index == 9
    assert layout.columns == {"first_name": 1, "last_name": 2, "gender": 3, "role": 4, "grade": 5, "dob": 6}
    assert layout.dropped == ["Classroom Teacher Name (First, Last)", "Participate in Class", "Participate in Unified Game Day"]
    assert (layout.info.school, layout.info.event, layout.info.school_year) == ("Lakeview Middle School", "Unified PE", "2025-26")


def test_brockton_layout_title_row_and_blank_row_under_header():
    rows = [
        ["Middle and High Schools - Event Date 5/28/2026", None, None],
        [None, None, None],
        ["Student Name", "DOB", "Grade", "School", "Teacher"],
        [None, None, None, None, None],
        ["Ava Stone", datetime(2011, 12, 2), 8, "Ashfield", "Abbott"],
    ]
    layout = detect_layout(rows, TODAY)
    assert layout.header_index == 2
    assert set(layout.columns) == {"full_name", "dob", "grade", "school"}
    assert layout.dropped == ["Teacher"]
    assert layout.info.school_year == "2025-26"
    assert "Event Date 5/28/2026" in layout.info.school_year_from


def test_first_and_last_beat_a_full_name_column():
    layout = detect_layout([["Name", "First Name", "Last Name"], ["x", "Ava", "Stone"]], TODAY)
    assert set(layout.columns) == {"first_name", "last_name"}


def test_no_roster_table():
    assert detect_layout([["Steps:", "1.) Download and copy this document"], ["Rosters Due:", "March 16th, 2026"]], TODAY) is None
    assert detect_layout([], TODAY) is None


def test_unlabeled_columns_recognized_from_contents():
    rows = [
        ["Student", "Info", None, "", "#"],
        ["Ava Stone", "3/14/2010", "F", "A", 1],
        ["Ben Ruiz", "4/2/2011", "M", "P", 2],
        ["Cy Lowe", "5/9/2009", "M", "UP", 3],
        ["Di Park", "6/30/2012", "F", "Athlete", 4],
    ]
    layout = detect_layout(rows, TODAY)
    assert layout.columns == {"full_name": 0, "dob": 1, "gender": 2, "role": 3}
    assert layout.how["dob"].startswith("contents of column B")
    assert "#" in layout.dropped  # a row counter isn't mistaken for grades


def test_content_inference_is_cautious():
    assert infer_from_values([104233, 104234, 104299, 104300], TODAY) is None  # IDs aren't DOBs
    assert infer_from_values(["1", "2", "3", "4", "5"], TODAY) is None  # a counter isn't a grade
    assert infer_from_values(["9", "10", "12+", "11", "9"], TODAY) == "grade"
    assert infer_from_values(["yes", "yes", "no"], TODAY) is None
    assert infer_from_values(["M", None, None, None, None, None], TODAY) is None  # mostly empty


def test_config_can_force_a_column():
    rows = [["Camper", "Info"], ["Ava Stone", "nope"]]
    assert detect_layout(rows, TODAY) is None
    layout = detect_layout(rows, TODAY, overrides={"full_name": ["Camper"], "dob": ["Info"]})
    assert layout.columns == {"full_name": 0, "dob": 1}
    assert "set in config" in layout.how["dob"]


def test_sheet_info_labels_and_dates():
    info = read_sheet_info([["SPECIAL OLYMPICS SDG ROSTER 2025-2026"]], TODAY)
    assert info.school_year == "2025-26"
    info = read_sheet_info([["School:", None, "Ridge High"], ["Sport: Unified Bocce"], ["Event date", datetime(2025, 10, 4)]], TODAY)
    assert (info.school, info.event, info.school_year) == ("Ridge High", "Unified Bocce", "2025-26")
    assert read_sheet_info([["Game Day Lead phone number:", "508-555-0142"]], TODAY).school_year == ""


@pytest.mark.parametrize(
    "tab, school, ok",
    [("CHS", "Chelmsford High School", True), ("McCarthy MS", "McCarthy Middle School", True),
     ("South Row Elementary", "South Row Elementary ", True), ("BHS", "Bellingham High School", True),
     ("Sheet1", "Anything", True), ("Parker MS", "Dana Whitcomb", False),
     ("Byam Elementary", "McCarthy Middle School", False)],
)
def test_tab_name_vs_school_name(tab, school, ok):
    assert tab_matches_school(tab, school) is ok
