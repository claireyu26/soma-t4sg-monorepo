"""Word rosters: tables, and students written as lines of text (styles from the BICO example)."""

import pytest

from ingest.readers import ReadError, read_file
from ingest.synthetic.generate_rosters import _write_docx
from ingest.text_roster import parse_line, parse_text_roster


@pytest.mark.parametrize(
    "line, name, dob, gender",
    [
        ("Tomas Reyes Vidal-  Male 2/11/13", "Tomas Reyes Vidal", "2/11/13", "Male"),
        ("Caleb Thornton - Male 3/22/11", "Caleb Thornton", "3/22/11", "Male"),
        ("Harper Quill - female 9/14/15", "Harper Quill", "9/14/15", "female"),
        ("Nolan Brisco M  7/21/2009", "Nolan Brisco", "7/21/2009", "M"),
        ("Kwame Adjei   11/30/2019   Male", "Kwame Adjei", "11/30/2019", "Male"),
        ("Desmond (DJ) Halloway   5/18/2017    Male ", "Desmond (DJ) Halloway", "5/18/2017", "Male"),
        ("JeVaughn Pratt          3/9/13       Male", "JeVaughn Pratt", "3/9/13", "Male"),
        ("Ronan Fairley (male) 08/27/2009", "Ronan Fairley", "08/27/2009", "male"),
        ("Evan Zhou (Male) 04/02/20031", "Evan Zhou", "04/02/20031", "Male"),
        ("Jordan M Rivera 3/14/2008", "Jordan M Rivera", "3/14/2008", ""),  # middle initial isn't gender
        ("Rivera, Jordan\t3/14/2008\tF", "Rivera, Jordan", "3/14/2008", "F"),
    ],
)
def test_one_student_per_line(line, name, dob, gender):
    assert parse_line(line) == {"name": name, "dob": dob, "gender": gender}


@pytest.mark.parametrize("line", ["Names for BICO Bowling, BICO Collaborative", "Total of 76 participants", "LREP wood", "LRTC 18+", ""])
def test_lines_without_a_date_are_not_students(line):
    assert parse_line(line) is None


def test_stacked_name_date_gender_and_headings():
    lines = list(enumerate([
        "Names for BICO Bowling, BICO Collaborative", "Total of 3 participants", "EDLP",
        "Rafael Ochoa Medina", "2/17/2023", "Male",
        "Ming Holloway ", "10/8/2021",
        "SMAP Students", "Silas Varga-   Male  6/3/13",
    ], start=1))
    found = parse_text_roster(lines)
    assert found == [
        (4, {"name": "Rafael Ochoa Medina", "dob": "2/17/2023", "gender": "Male"}),
        (7, {"name": "Ming Holloway", "dob": "10/8/2021", "gender": ""}),
        (10, {"name": "Silas Varga", "dob": "6/3/13", "gender": "Male"}),
    ]


def test_docx_tables_and_text(tmp_path):
    path = tmp_path / "roster.docx"
    _write_docx(path, [
        ("p", "Bowling roster"),
        ("p", "Caleb Thornton - Male 3/22/11"),
        ("tbl", [["Name", "Gender", "DOB"], ["Lena Vasquez", "F", "2/9/2014"]]),
        ("p", "Nolan Brisco M  7/21/2009"),
        ("tbl", [["Student First", "Student Last", "Gender", "DOB"], ["Felix", "Arden", "M", "4/12/15"]]),
    ])
    text, t1, t2 = read_file(path)
    assert (text.name, t1.name, t2.name) == ("text", "table 1", "table 2")
    assert text.rows[1:] == [["Caleb Thornton", "3/22/11", "Male"], ["Nolan Brisco", "7/21/2009", "M"]]
    assert [text.source_row(i) for i in (1, 2)] == [2, 3]  # line numbers, not table positions
    assert text.extra_flags == ["parsed_from_text"]
    assert t1.rows == [["Name", "Gender", "DOB"], ["Lena Vasquez", "F", "2/9/2014"]]
    assert t2.source_row(1) == 2


def test_broken_word_file(tmp_path):
    bad = tmp_path / "bad.docx"
    bad.write_bytes(b"not a zip")
    with pytest.raises(ReadError, match="real .docx"):
        read_file(bad)
    empty = tmp_path / "empty.docx"
    _write_docx(empty, [("p", "Nothing to see here")])
    with pytest.raises(ReadError, match="No tables or student lines"):
        read_file(empty)
