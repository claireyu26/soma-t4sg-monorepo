from ingest.contract import PARTICIPANT_COLUMNS, validate_rows
from ingest.flags import FLAGS


def good_row(**overrides):
    row = {c: "" for c in PARTICIPANT_COLUMNS}
    row.update(
        record_id="rec_1", first_name="Jordan", last_name="Rivera", full_name_raw="RIVERA, jordan",
        name_key="jordan rivera", dob="2008-03-14", dob_is_estimated="false", gender="Unknown",
        role="Athlete", source_file="x.xlsx", source_row="17", cleaning_flags="name_reordered",
    )
    row.update(overrides)
    return row


def test_valid_row_passes():
    assert validate_rows(PARTICIPANT_COLUMNS, [good_row()]) == []


def test_header_must_match_exactly():
    assert validate_rows(PARTICIPANT_COLUMNS[:-1], []) != []
    assert "out of order" in validate_rows(list(reversed(PARTICIPANT_COLUMNS)), [])[0]


def test_bad_values_are_caught():
    bad = [
        good_row(record_id="a", role="Partner"),
        good_row(record_id="b", gender="M"),
        good_row(record_id="c", dob="3/14/2008"),
        good_row(record_id="d", dob_is_estimated="yes"),
        good_row(record_id="e", last_name=""),
        good_row(record_id="f", cleaning_flags="a, b"),
        good_row(record_id="g", source_row="0"),
        good_row(record_id="g"),
        good_row(record_id="h", dob="", dob_is_estimated="true"),
    ]
    errors = validate_rows(PARTICIPANT_COLUMNS, bad)
    assert len(errors) == len(bad)


def test_every_flag_name_is_contract_safe():
    import re

    assert all(re.fullmatch(r"[a-z0-9_]+", f) for f in FLAGS)


def test_every_flag_is_documented_in_the_readme():
    from pathlib import Path

    readme = (Path(__file__).resolve().parents[1] / "README.md").read_text(encoding="utf-8")
    undocumented = [f for f in FLAGS if f"| `{f}` |" not in readme]
    assert undocumented == [], f"add these flags to ingest/README.md: {undocumented}"
