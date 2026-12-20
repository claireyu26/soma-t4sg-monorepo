"""End-to-end: the synthetic rosters in samples/synthetic/rosters through the whole pipeline.
They copy the layouts of the example rosters SOMA sent."""

import csv
import shutil
from datetime import date
from pathlib import Path

import openpyxl
import pytest

from ingest import contract
from ingest.cli import main
from ingest.pipeline import run

REPO = Path(__file__).resolve().parents[2]
ROSTERS = REPO / "samples" / "synthetic" / "rosters"
ANSWER_KEY = REPO / "samples" / "synthetic" / "rosters_answer_key.csv"
TODAY = date(2026, 11, 26)
EMPTY_CONFIGS = REPO / "ingest" / "tests" / "no-configs-here"


@pytest.fixture(scope="module")
def result(tmp_path_factory):
    return run(ROSTERS, tmp_path_factory.mktemp("out"), today=TODAY)


def rows_from(result, prefix):
    return [r for r in result.rows if r["source_file"].startswith(prefix)]


def read_csv(path):
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        return reader.fieldnames, list(reader)


def test_every_file_and_tab_imports(result):
    assert not result.failed
    files = {r.source_file.split("#")[0] for r in result.imported}
    assert files == {p.name for p in ROSTERS.iterdir()}
    assert len(result.imported) == 15
    assert result.tables_without_roster == ["UCS Unified Sports Registration.xlsx#Deadlines and Overview"]


def test_works_with_no_configs_at_all(tmp_path):
    res = run(ROSTERS, tmp_path, configs_dir=EMPTY_CONFIGS, today=TODAY, write=False)
    assert not res.failed and len(res.imported) == 15


def test_output_file_matches_the_contract(result):
    path = result.outputs["clean"]
    assert contract.validate_file(path) == []
    header, rows = read_csv(path)
    assert header == contract.PARTICIPANT_COLUMNS
    assert len(rows) == len(result.rows) > 300


def test_every_answer_key_row_is_accounted_for(result):
    _, key = read_csv(ANSWER_KEY)
    rows = {(r["source_file"], int(r["source_row"])) for r in result.rows}
    left_out = {(r.source_file, row) for r in result.imported for row, _ in r.skipped}
    for k in key:
        where = (k["source_file"], int(k["source_row"]))
        assert where in rows or where in left_out, where
    assert len(rows) == sum(1 for k in key if k["planted"] != "one_name_only")


def test_raw_values_kept_next_to_cleaned_ones(result):
    _, raw_rows = read_csv(result.outputs["raw"])
    assert [r["record_id"] for r in raw_rows] == [r["record_id"] for r in result.rows]
    for row in result.rows:
        assert row["full_name_raw"]
        if row["dob"] and row["dob_is_estimated"] == "false":
            assert row["dob_raw"], row["record_id"]


def test_ucs_school_event_and_year_come_from_above_the_table(result):
    bhs = rows_from(result, "UCS Unified Sports Registration.xlsx#BHS")
    assert {r["school_name"] for r in bhs} == {"Bellingham High School"}
    assert {r["event"] for r in bhs} == {"Unified PE"}
    assert {r["school_year"] for r in bhs} == {"2025-26"}
    assert all("school_from_file" in r["cleaning_flags"] for r in bhs)
    assert {r["gender"] for r in rows_from(result, "UCS Unified Sports Registration.xlsx#BMS")} == {"Unknown"}


def test_ucs_copy_paste_mistakes_are_flagged(result):
    macy = rows_from(result, "UCS Unified Sports Registration.xlsx#Macy")
    assert all("school_sheet_mismatch" in r["cleaning_flags"] for r in macy)
    south = rows_from(result, "UCS Unified Sports Registration.xlsx#South")
    assert all({"school_sheet_mismatch", "school_unmapped"} <= set(r["cleaning_flags"].split(";")) for r in south)
    warnings = [w for r in result.imported for w in r.warnings]
    assert any("can't represent" in w for w in warnings)  # the broken date cell
    assert any("dob_implausible" in r["cleaning_flags"] for r in rows_from(result, "UCS"))  # DOB typed as 2025


def test_brockton_year_from_title_and_district_abbreviations(result):
    brockton = rows_from(result, "Brockton SDG.xlsx")
    assert {r["school_year"] for r in brockton} == {"2025-26"}
    assert {r["event"] for r in brockton} == {"Brockton SDG"}
    bhs = [r for r in brockton if r["school_raw"] == "BHS"]
    assert bhs and {r["school_name"] for r in bhs} == {"Brockton High School"}
    bell_bhs = [r for r in rows_from(result, "Bellingham") if r["school_raw"] == "BHS"]
    assert bell_bhs and {r["school_name"] for r in bell_bhs} == {"Bellingham High School"}
    assert any("name_nickname_in_parens" in r["cleaning_flags"] for r in brockton)
    assert {"SP", "Post Grad"} <= {r["grade"] for r in brockton}


def test_bellingham_both_tabs_and_no_school_year(result, tmp_path):
    bell = rows_from(result, "Bellingham - BMR Traditional Day Games.xlsx")
    assert {r["source_file"].split("#")[1] for r in bell} == {"Bellingham", "BMR"}
    assert any("name_reordered" in r["cleaning_flags"] for r in bell)  # BMR tab is "Last, First"
    # Like the real file, nothing in it says the school year, and it has no DOB column.
    assert all("school_year_missing" in r["cleaning_flags"] and r["dob"] == "" for r in bell)
    rerun = run(ROSTERS, tmp_path, school_year="2025-26", today=TODAY, write=False)
    bell = rows_from(rerun, "Bellingham - BMR Traditional Day Games.xlsx")
    estimated = [r for r in bell if r["dob_is_estimated"] == "true"]
    assert len(estimated) > 50 and all(r["dob"].endswith("-10-31") for r in estimated)
    ucs = rows_from(rerun, "UCS")  # a year written in the file still wins over --school-year
    assert {r["school_year"] for r in ucs} == {"2025-26"}


def test_word_roster(result):
    bico = rows_from(result, "BICO Bowling 2025-26.docx")
    assert {r["source_file"].split("#")[1] for r in bico} == {"text", "table 1", "table 2"}
    text_rows = [r for r in bico if r["source_file"].endswith("#text")]
    assert all("parsed_from_text" in r["cleaning_flags"] for r in text_rows)
    assert {r["role"] for r in bico} == {"Athlete"} and {r["event"] for r in bico} == {"BICO Bowling"}
    assert any(r["dob_raw"] == "04/02/20031" and "dob_unparsed" in r["cleaning_flags"] for r in bico)


def test_boston_two_digit_years_and_p_for_partner(result):
    boston = rows_from(result, "boston")
    assert any("dob_2digit_year" in r["cleaning_flags"] for r in boston)
    assert any(r["role"] == "Unified Partner" for r in boston)
    assert all(r["gender"] == "Unknown" for r in boston)  # no gender column: never guessed


def test_unmapped_schools_are_reported_not_guessed(result):
    assert {"BMS", "KMA", "BICO", "Plouffe", "MPTVHS", "E.S. Brown", "Dana Whitcomb"} <= set(result.unmapped_schools)
    for r in result.rows:
        if "school_unmapped" in r["cleaning_flags"]:
            assert r["school_name"] == "" and r["county"] == ""


def test_junk_rows_are_left_out_with_reasons(result):
    reasons = {reason for r in result.imported for _, reason in r.skipped}
    assert reasons == {"one_name_part", "repeated_header", "no_name"}


def test_record_ids_are_stable_between_runs(result, tmp_path):
    again = run(ROSTERS, tmp_path, today=TODAY, write=False)
    assert [r["record_id"] for r in again.rows] == [r["record_id"] for r in result.rows]


def test_report_has_counts_and_no_student_names(result):
    report = result.outputs["report"].read_text(encoding="utf-8")
    for section in ("## Summary", "### How columns were read", "## Flags", "## School values to add", "## Rows left out"):
        assert section in report
    for r in result.rows:
        assert r["full_name_raw"].strip() not in report
        assert not r["student_id"] or r["student_id"] not in report


def test_dropped_columns_never_reach_the_output(result):
    text = result.outputs["clean"].read_text(encoding="utf-8")
    assert "555-01" not in text and "example.org" not in text
    for teacher_word in ("Abbott", "Barlow", "Castellano"):
        assert teacher_word not in {r["last_name"] for r in result.rows}


def test_unsupported_and_rosterless_files_are_reported_not_fatal(tmp_path):
    folder = tmp_path / "rosters"
    folder.mkdir()
    shutil.copy(ROSTERS / "Brockton SDG.xlsx", folder)
    (folder / "es_brown.pdf").write_bytes(b"%PDF-1.4 fake")
    (folder / "~$Brockton SDG.xlsx").write_bytes(b"lock file")
    (folder / "notes.txt").write_text("not a roster", encoding="utf-8")
    with open(folder / "mystery.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["Item", "Thing"], ["x", "y"]])
    res = run(folder, tmp_path / "out", today=TODAY)
    failed = {r.source_file: r.error for r in res.failed}
    assert set(failed) == {"es_brown.pdf", "mystery.csv"}
    assert "template" in failed["es_brown.pdf"]
    assert "No roster table found" in failed["mystery.csv"]
    assert {r.source_file.split("#")[0] for r in res.imported} == {"Brockton SDG.xlsx"}


def test_an_unseen_format_imports_without_a_config(tmp_path):
    """A roster layout ingest has never seen: title rows, odd headers, extra columns."""
    folder = tmp_path / "rosters"
    folder.mkdir()
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Lakeside Collaborative - Bocce, Fall 2025"])
    ws.append([])
    ws.append(["Athlete Name", "Birthday", "Sex", "Gr.", "Type", "Bus #", "Parent Cell"])
    ws.append(["RIVERA, JORDAN", "3/14/2008", "M", "12", "UP", "4", "508-555-0100"])
    ws.append(["Ana Lima", "4/2/2010", "F", "10th", "Athlete", "4", "508-555-0101"])
    wb.save(folder / "lakeside.xlsx")
    res = run(folder, tmp_path / "out", configs_dir=EMPTY_CONFIGS, today=TODAY, write=False)
    first, second = res.rows
    assert (first["first_name"], first["last_name"], first["role"], first["gender"]) == ("Jordan", "Rivera", "Unified Partner", "Male")
    assert (second["dob"], second["grade"], second["school_year"]) == ("2010-04-02", "10", "2025-26")
    assert res.imported[0].dropped_columns == ["Bus #", "Parent Cell"]


def test_config_still_handles_what_a_file_cant_say(tmp_path):
    configs = tmp_path / "configs"
    configs.mkdir()
    (configs / "lakeside.toml").write_text(
        'district = "Bellingham"\n'
        '[match]\nfile_patterns = ["lakeside*"]\n'
        '[columns]\nfull_name = "Camper"\n'
        '[defaults]\nschool = "BHS"\nevent = "Lakeside Bocce"\n'
        '[options]\nname_order = "last_first"\n'
        '[value_maps.role]\nS = "Athlete"\n',
        encoding="utf-8",
    )
    folder = tmp_path / "rosters"
    folder.mkdir()
    with open(folder / "lakeside_2025-26.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["Camper", "Birthday", "Athlete or Partner"], ["RIVERA JORDAN", "3/14/2008", "S"]])
    [row] = run(folder, tmp_path / "out", configs_dir=configs, today=TODAY, write=False).rows
    assert (row["first_name"], row["last_name"], row["role"]) == ("Jordan", "Rivera", "Athlete")
    assert (row["school_name"], row["event"]) == ("Bellingham High School", "Lakeside Bocce")


def test_school_year_option_and_missing_year(tmp_path):
    folder = tmp_path / "rosters"
    folder.mkdir()
    with open(folder / "forms.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["STUDENT NAME", "GRADE"], ["Jordan Rivera", "12"]])
    [row] = run(folder, tmp_path / "a", configs_dir=EMPTY_CONFIGS, today=TODAY, write=False).rows
    assert row["school_year"] == "" and row["dob"] == ""
    assert "school_year_missing" in row["cleaning_flags"] and "dob_missing" in row["cleaning_flags"]
    [row] = run(folder, tmp_path / "b", configs_dir=EMPTY_CONFIGS, school_year="2025-2026", today=TODAY, write=False).rows
    assert (row["school_year"], row["dob"], row["dob_is_estimated"]) == ("2025-26", "2008-10-31", "true")


def test_dob_1031_placeholder_option(tmp_path):
    configs = tmp_path / "configs"
    configs.mkdir()
    (configs / "master.toml").write_text(
        '[match]\nfile_patterns = ["master*"]\n[options]\ndob_1031_is_placeholder = true\n', encoding="utf-8"
    )
    folder = tmp_path / "rosters"
    folder.mkdir()
    with open(folder / "master_2023-24.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["First", "Last", "DOB"], ["Jordan", "Rivera", "10/31/2008"], ["Sam", "Lee", "3/14/2008"]])
    first, second = run(folder, tmp_path / "out", configs_dir=configs, today=TODAY, write=False).rows
    assert first["dob_is_estimated"] == "true" and "dob_1031_assumed_placeholder" in first["cleaning_flags"]
    assert second["dob_is_estimated"] == "false"


def test_cli_one_command(tmp_path, capsys):
    assert main([str(ROSTERS), "--out", str(tmp_path), "--today", "2026-11-26"]) == 0
    assert (tmp_path / "participants_clean.csv").exists() and (tmp_path / "cleaning_report.md").exists()
    assert "Imported 7 of 7 file(s)" in capsys.readouterr().out


def test_cli_setup_errors_exit_1(tmp_path, capsys):
    assert main([str(tmp_path / "nope")]) == 1
    assert "not found" in capsys.readouterr().err
    assert main([str(ROSTERS), "--school-year", "next year", "--out", str(tmp_path)]) == 1


def test_one_file_crashing_doesnt_sink_the_rest(tmp_path, monkeypatch):
    """An unexpected error in one file (not a ReadError) is reported for that file only."""
    from ingest import pipeline

    rosters = tmp_path / "in"
    rosters.mkdir()
    shutil.copy(ROSTERS / "Mark Hoyle Elem UGD 26 roster - SOMA reg.csv", rosters / "good.csv")
    shutil.copy(ROSTERS / "Mark Hoyle Elem UGD 26 roster - SOMA reg.csv", rosters / "boom.csv")
    real_read = pipeline.read_file

    def read_file(path, sheet=None):
        if path.name == "boom.csv":
            raise MemoryError()
        return real_read(path, sheet)

    monkeypatch.setattr(pipeline, "read_file", read_file)
    res = run(rosters, tmp_path / "out", configs_dir=EMPTY_CONFIGS, today=TODAY)
    assert [r.source_file for r in res.failed] == ["boom.csv"]
    assert "ran out of memory" in res.failed[0].error
    assert {r["source_file"] for r in res.rows} == {"good.csv"}


def test_upload_district_reads_district_only_aliases(tmp_path):
    rosters = tmp_path / "in"  # outputs go next to it, not inside, so they aren't read as rosters
    rosters.mkdir()
    (rosters / "roster.csv").write_text("Name,DOB,School\nJane Doe,2010-01-02,BHS\n", encoding="utf-8")
    no_district = run(rosters, tmp_path / "a", configs_dir=EMPTY_CONFIGS, today=TODAY)
    assert no_district.rows[0]["school_name"] == ""  # BHS is ambiguous statewide
    brockton = run(rosters, tmp_path / "b", configs_dir=EMPTY_CONFIGS, today=TODAY, district="Brockton")
    assert brockton.rows[0]["school_name"] == "Brockton High School"


def test_cli_exits_2_when_some_files_fail(tmp_path):
    # The review app relies on this code to tell "some files unreadable" from a real failure.
    rosters = tmp_path / "in"
    rosters.mkdir()
    shutil.copy(ROSTERS / "Mark Hoyle Elem UGD 26 roster - SOMA reg.csv", rosters / "good.csv")
    (rosters / "broken.xlsx").write_text("not a zip", encoding="utf-8")
    assert main([str(rosters), "--out", str(tmp_path / "out"), "--configs", str(EMPTY_CONFIGS)]) == 2
