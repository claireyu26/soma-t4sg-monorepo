"""Pull student rows out of free text, for Word rosters that aren't laid out as a table.

Handles the shapes seen in real rosters, one student per line:

    Caleb Thornton - Male 3/22/11            Nolan Brisco M  7/21/2009
    Kwame Adjei   11/30/2019   Male        Ronan Fairley (male) 08/27/2009

and one field per line:

    Rafael Ochoa Medina
    2/17/2023
    Male

Lines without a date (titles, class headings like "LREP wood", "Total of 76
participants") are skipped. Every row found this way is flagged parsed_from_text.
"""

from __future__ import annotations

import re

from .rules.text import squash

_DATE = re.compile(r"(?<![\d/])(\d{1,2}\s*[/.\-]\s*\d{1,2}\s*[/.\-]\s*\d{2,5})(?![\d/])")
_GENDER_WORD = re.compile(r"\(?\b(male|female|boy|girl)\b\)?", re.IGNORECASE)
_MARK = "¤"  # stands in for the date while we look at what's next to it
# A lone M/F only counts as gender right next to the date ("Brisco M 7/21/2009"), so a
# middle initial elsewhere in the name isn't mistaken for one.
_GENDER_LETTER = re.compile(
    rf"\(?\b([MmFf])\b\)?\s*[-–—,]?\s*{_MARK}|{_MARK}\s*[-–—,]?\s*\(?\b([MmFf])\b\)?"
)
_GENDER_ONLY = re.compile(r"\(?\s*(male|female|boy|girl|m|f)\s*\)?", re.IGNORECASE)
_EDGES = " -–—:;|,\t"


def parse_line(text: str) -> dict[str, str] | None:
    """One line with a name and a date (and maybe a gender). None if there's no date."""
    m = _DATE.search(text)
    if not m:
        return None
    dob = re.sub(r"\s+", "", m.group(1))
    rest = f"{text[:m.start()]} {_MARK} {text[m.end():]}"
    gender = ""
    words = list(_GENDER_WORD.finditer(rest))
    if words:
        g = words[-1]
        gender, rest = g.group(1), rest[:g.start()] + " " + rest[g.end():]
    else:
        g = _GENDER_LETTER.search(rest)
        if g:
            gender, rest = g.group(1) or g.group(2), rest[:g.start()] + f" {_MARK} " + rest[g.end():]
    name = squash(rest.replace(_MARK, " ").replace("\t", " ")).strip(_EDGES)
    if not re.search(r"[^\W\d_]", name):
        return None
    return {"name": name, "dob": dob, "gender": gender}


def _looks_like_name(text: str) -> bool:
    t = squash(text)
    if not t or ":" in t or re.search(r"\d", t):
        return False
    letters = sum(ch.isalpha() for ch in t)
    return 1 <= len(t.split()) <= 6 and letters >= 0.7 * len(t.replace(" ", ""))


def parse_text_roster(lines: list[tuple[int, str]]) -> list[tuple[int, dict[str, str]]]:
    """(line number, text) pairs in, (line number of the student's name, fields) out."""
    out: list[tuple[int, dict[str, str]]] = []
    i, n = 0, len(lines)
    while i < n:
        number, text = lines[i]
        record = parse_line(text)
        if record:
            out.append((number, record))
            i += 1
            continue
        if i + 1 < n and _DATE.fullmatch(lines[i + 1][1].strip()) and _looks_like_name(text):
            record = {"name": squash(text), "dob": re.sub(r"\s+", "", lines[i + 1][1].strip()), "gender": ""}
            step = 2
            if i + 2 < n:
                g = _GENDER_ONLY.fullmatch(lines[i + 2][1].strip())
                if g:
                    record["gender"], step = g.group(1), 3
            out.append((number, record))
            i += step
            continue
        i += 1
    return out
