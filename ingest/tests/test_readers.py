"""Files that can't be read get a message a person can act on (shown in the review app)."""

import pytest

from ingest.readers import ReadError, read_file

OLE = bytes.fromhex("D0CF11E0A1B11AE1") + b"\x00" * 504


def _err(tmp_path, name, data):
    p = tmp_path / name
    p.write_bytes(data)
    with pytest.raises(ReadError) as e:
        read_file(p)
    return str(e.value)


def test_empty_files(tmp_path):
    assert "empty" in _err(tmp_path, "a.csv", b"")
    assert "empty" in _err(tmp_path, "b.csv", b"\r\n  \n")
    assert "empty" in _err(tmp_path, "c.xlsx", b"")


def test_old_xls_or_password_protected_workbook(tmp_path):
    msg = _err(tmp_path, "roster.xlsx", OLE)
    assert ".xls" in msg and "password" in msg and "Save As" in msg


def test_not_really_excel_or_damaged(tmp_path):
    assert "isn't really an Excel file" in _err(tmp_path, "a.xlsx", b"First,Last\nA,B\n")
    msg = _err(tmp_path, "b.xlsx", b"PK\x03\x04" + b"garbage" * 50)
    assert "damaged" in msg and "BadZipFile" in msg


def test_excel_file_named_csv(tmp_path):
    assert "Rename it to .xlsx" in _err(tmp_path, "roster.csv", b"PK\x03\x04rest of a zip")
    assert "Rename it to .xlsx" in _err(tmp_path, "roster.csv", OLE)


def test_bom_and_latin1_keep_accents(tmp_path):
    (tmp_path / "bom.csv").write_bytes("﻿Name,DOB\nJosé Núñez,2011-02-03\n".encode("utf-8"))
    (tmp_path / "latin1.csv").write_bytes("Name,DOB\nZoë Müller,2011-02-03\n".encode("latin-1"))
    assert read_file(tmp_path / "bom.csv")[0].rows[1][0] == "José Núñez"
    assert read_file(tmp_path / "bom.csv")[0].rows[0][0] == "Name"
    assert read_file(tmp_path / "latin1.csv")[0].rows[1][0] == "Zoë Müller"
