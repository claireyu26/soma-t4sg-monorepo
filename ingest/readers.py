"""Step 0: get a roster file into tables of cell values.

Supported: .xlsx / .xlsm (Excel, Google Sheets downloads; every tab is read), .csv /
.tsv, and .docx (Word: every table, plus students written as lines of text). PDFs and
paper forms are copied into the CSV template by a person; old .xls/.doc files need
"Save As" .xlsx/.docx.
"""

from __future__ import annotations

import csv
import io
import re
import warnings
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .text_roster import parse_text_roster

SPREADSHEET_EXTS = {".xlsx", ".xlsm"}
TEXT_EXTS = {".csv", ".tsv"}
WORD_EXTS = {".docx"}
SUPPORTED_EXTS = SPREADSHEET_EXTS | TEXT_EXTS | WORD_EXTS

_TEMPLATE_HINT = "Copy the rows into ingest/templates/roster_template.csv."
UNSUPPORTED_HINTS = {
    ".xls": "Old Excel format. Open it and Save As .xlsx, then re-run.",
    ".doc": "Old Word format. Open it and Save As .docx, then re-run.",
    ".pdf": f"PDF rosters aren't read automatically yet. {_TEMPLATE_HINT}",
    ".jpg": f"Scans/photos of paper forms need typing in (no OCR yet). {_TEMPLATE_HINT}",
    ".jpeg": f"Scans/photos of paper forms need typing in (no OCR yet). {_TEMPLATE_HINT}",
    ".png": f"Scans/photos of paper forms need typing in (no OCR yet). {_TEMPLATE_HINT}",
    ".heic": f"Scans/photos of paper forms need typing in (no OCR yet). {_TEMPLATE_HINT}",
}

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class ReadError(Exception):
    pass


@dataclass
class Sheet:
    """One table of cells: an Excel tab, a CSV, a Word table, or a Word doc's text lines."""

    name: str  # tab name, "table 1", "text", or "" for CSV
    rows: list[list[Any]]
    # Row number to show Mia for each row (1-based). None = position in `rows`.
    row_numbers: list[int] | None = None
    extra_flags: list[str] = field(default_factory=list)  # added to every row from this table
    warnings: list[str] = field(default_factory=list)  # problems noticed while reading
    is_tab: bool = False  # an Excel tab (its name might be a school name)

    def source_row(self, index: int) -> int:
        return self.row_numbers[index] if self.row_numbers else index + 1


def read_file(path: Path, sheet: str | None = None) -> list[Sheet]:
    """Read every table in a roster file. For Excel, `sheet` limits it to one tab."""
    ext = path.suffix.lower()
    if ext in TEXT_EXTS:
        return [Sheet("", _read_text(path))]
    if ext in SPREADSHEET_EXTS:
        return _read_excel(path, sheet)
    if ext in WORD_EXTS:
        return _read_docx(path)
    raise ReadError(UNSUPPORTED_HINTS.get(ext, f"Unsupported file type '{ext}'."))


# --- CSV ----------------------------------------------------------------------


def _decode(data: bytes) -> str:
    # Excel on Windows saves "CSV" as cp1252, Google Sheets and Excel "CSV UTF-8" as UTF-8.
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ReadError("Couldn't work out the file's text encoding.")


def _read_text(path: Path) -> list[list[Any]]:
    data = path.read_bytes()
    if not data.strip():
        raise ReadError("The file is empty. Check you picked the right file.")
    if data.startswith(b"PK\x03\x04") or data.startswith(_OLE_SIGNATURE):
        raise ReadError(
            f"This is an Excel or Word file with a {path.suffix} name. Rename it to .xlsx "
            "(or open it in Excel and Save As CSV UTF-8)."
        )
    text = _decode(data)
    if path.suffix.lower() == ".tsv":
        delimiter = "\t"
    else:
        try:
            delimiter = csv.Sniffer().sniff(text[:4096], delimiters=",;\t").delimiter
        except csv.Error:
            delimiter = ","
    return [[c if c != "" else None for c in row] for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)]


# --- Excel --------------------------------------------------------------------

# First bytes of an OLE2 compound file: old .xls, .doc, and password-protected (encrypted) .xlsx.
_OLE_SIGNATURE = bytes.fromhex("D0CF11E0A1B11AE1")

_BAD_DATE = re.compile(r"Cell (\$?[A-Z]+\$?\d+) is marked as a date but the serial value .* outside the limits")


def _read_excel(path: Path, sheet: str | None) -> list[Sheet]:
    try:
        import openpyxl
    except ImportError as e:  # pragma: no cover
        raise ReadError("openpyxl isn't installed. Run: pip install -r ingest/requirements.txt") from e
    with open(path, "rb") as f:
        head = f.read(8)
    if not head:
        raise ReadError("The file is empty (0 bytes). Check you picked the right file.")
    if head == _OLE_SIGNATURE:
        # Old .xls files and password-protected .xlsx files are both stored in this format.
        raise ReadError(
            "This is an old-format Excel file (.xls) or a password-protected workbook, renamed .xlsx. "
            "Open it in Excel, remove any password (File > Info > Protect Workbook), and Save As "
            "\"Excel Workbook (.xlsx)\"."
        )
    if not head.startswith(b"PK"):
        raise ReadError("This isn't really an Excel file (it may be a renamed CSV, PDF or web page). Open it in Excel and Save As .xlsx.")
    try:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    except Exception as e:  # corrupt or truncated file, ...
        raise ReadError(
            f"The file looks damaged, so Excel's format couldn't be read ({type(e).__name__}). "
            "Open it in Excel and Save As .xlsx again."
        ) from e
    try:
        if sheet:
            if sheet not in wb.sheetnames:
                raise ReadError(f"No tab named '{sheet}'. Tabs in this file: {wb.sheetnames}")
            names = [sheet]
        else:
            names = list(wb.sheetnames)
        sheets = []
        for name in names:
            ws = wb[name]
            # Some exporters (incl. Google Sheets) write a wrong sheet size; without this,
            # read-only mode can silently stop early.
            ws.reset_dimensions()
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always")
                rows = [list(r) for r in ws.iter_rows(values_only=True)]
            notes = []
            for w in caught:
                m = _BAD_DATE.search(str(w.message))
                notes.append(
                    f"Cell {m.group(1)} holds a date Excel can't represent; it was read as unreadable."
                    if m else f"Excel warning: {w.message}"
                )
            sheets.append(Sheet(name, rows, warnings=notes, is_tab=True))
        return sheets
    finally:
        wb.close()


# --- Word ---------------------------------------------------------------------


def _blocks(parent: ET.Element):
    """Paragraphs and tables in document order (unwrapping content controls)."""
    for child in parent:
        if child.tag == f"{W}sdt":
            content = child.find(f"{W}sdtContent")
            if content is not None:
                yield from _blocks(content)
        else:
            yield child


def _paragraph_text(p: ET.Element) -> str:
    parts = []
    for el in p.iter():
        if el.tag == f"{W}t":
            parts.append(el.text or "")
        elif el.tag == f"{W}tab":
            parts.append("\t")
        elif el.tag in (f"{W}br", f"{W}cr"):
            parts.append("\n")
    return "".join(parts)


def _cell_text(tc: ET.Element) -> str | None:
    text = " ".join(_paragraph_text(p).replace("\n", " ") for p in tc.findall(f"{W}p")).strip()
    return text or None


def _read_docx(path: Path) -> list[Sheet]:
    try:
        with zipfile.ZipFile(path) as z:
            root = ET.fromstring(z.read("word/document.xml"))
    except (zipfile.BadZipFile, KeyError, ET.ParseError) as e:
        raise ReadError(f"Couldn't open this Word file ({type(e).__name__}). Is it a real .docx?") from e
    body = root.find(f"{W}body")
    if body is None:
        raise ReadError("This Word file has no content.")

    lines: list[tuple[int, str]] = []
    tables: list[list[list[Any]]] = []
    for block in _blocks(body):
        if block.tag == f"{W}p":
            for line in _paragraph_text(block).split("\n"):
                if line.strip():
                    lines.append((len(lines) + 1, line))
        elif block.tag == f"{W}tbl":
            tables.append([[_cell_text(tc) for tc in tr.findall(f"{W}tc")] for tr in block.findall(f"{W}tr")])

    sheets: list[Sheet] = []
    found = parse_text_roster(lines)
    if found:
        rows: list[list[Any]] = [["Name", "DOB", "Gender"]]
        rows += [[r["name"], r["dob"], r["gender"] or None] for _, r in found]
        sheets.append(Sheet("text", rows, row_numbers=[0] + [n for n, _ in found], extra_flags=["parsed_from_text"]))
    for i, table in enumerate(tables, start=1):
        sheets.append(Sheet(f"table {i}", table))
    if not sheets:
        raise ReadError("No tables or student lines (name + date of birth) found in this Word file.")
    return sheets
