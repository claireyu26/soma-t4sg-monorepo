"""Every cleaning flag the pipeline can add to a row, in one place.

Golden rule from the project plan: keep the raw value next to the cleaned one, and
add a flag whenever a rule guesses or fails. The cleaning report and the README
both read their flag descriptions from this table, so a new flag goes here first.

Each entry is: flag -> (what happened, what Mia should do about it).
"""

from __future__ import annotations

FLAGS: dict[str, tuple[str, str]] = {
    # --- names -------------------------------------------------------------
    "name_reordered": (
        "Name was written last-name-first (e.g. 'Rivera, Jordan') and was split that way.",
        "Nothing usually. Spot-check if the split looks odd.",
    ),
    "name_split_guess": (
        "Name had 3+ words and no comma, so the split is a guess: first word = first name, the rest = "
        "last name ('Mateo Pires Barbosa' -> Lucas / Pires Barbosa; 'Mary Ann Smith' -> Mary / Ann Smith).",
        "Check first_name / last_name against full_name_raw.",
    ),
    "name_nickname_in_parens": (
        "A nickname in parentheses or quotes was taken out of the name "
        "(e.g. 'Gerald (Gus) Whitman'). It's still in full_name_raw.",
        "Nothing. Dedup can use full_name_raw to match the nickname.",
    ),
    "name_chars_removed": (
        "Stray characters were removed from the name (*, digits, list numbers like '1.', "
        "extra commas or symbols).",
        "Spot-check against full_name_raw.",
    ),
    # --- school ------------------------------------------------------------
    "school_from_file": (
        "School was blank on the row and was filled in for the whole table: from a "
        "'School Name:' box above the table, or the format config.",
        "Nothing, unless the table wasn't really all one school.",
    ),
    "school_sheet_mismatch": (
        "The tab's name and the 'School Name:' written on that tab look like different schools "
        "(e.g. tab 'Byam Elementary' says 'McCarthy Middle School'). The School Name was used.",
        "Check which is right and fix the roster.",
    ),
    "school_missing": (
        "No school on the row and none set for the file.",
        "Fill in from the source if known.",
    ),
    "school_unmapped": (
        "School value isn't in the school alias table, so school_name and county are blank. "
        "The original is in school_raw.",
        "Add the value to ingest/reference/school_aliases.csv and re-run.",
    ),
    # --- date of birth -----------------------------------------------------
    "dob_2digit_year": (
        "DOB had a 2-digit year. Century chosen by rule: 19YY if YY is after this year, else 20YY.",
        "Nothing usually. dob_implausible is also added if the result looks wrong.",
    ),
    "dob_day_month_swapped": (
        "DOB's first number was over 12, so it was read as day/month/year instead of the "
        "usual US month/day/year.",
        "Confirm the date if possible.",
    ),
    "dob_unparsed": (
        "DOB couldn't be read. The original is in dob_raw.",
        "Fix in the source roster, or leave it if the 10/31 estimate is good enough.",
    ),
    "dob_implausible": (
        "DOB gives an age outside 3 to 30 today. The value is kept as-is.",
        "Check for a typo in the year.",
    ),
    "dob_estimated_from_grade": (
        "No usable DOB, so dob is the 10/31 placeholder worked out from grade and school year "
        "(dob_is_estimated = true).",
        "Nothing. Estimated DOBs are weak evidence in dedup and kept out of age analysis.",
    ),
    "dob_missing": (
        "No DOB, and no estimate was possible (grade or school year missing or unclear).",
        "Fill in from the source if known.",
    ),
    "dob_1031_assumed_placeholder": (
        "DOB is 10/31 in a file whose config says 10/31 dates are placeholders "
        "(e.g. older master workbook tabs), so it's marked estimated.",
        "Nothing, unless this student really was born on 10/31.",
    ),
    # --- grade -------------------------------------------------------------
    "grade_12plus": (
        "Grade is '12+' or another post-12th value ('Post Grad', 'Transition'). Kept as written; "
        "no DOB estimate made from it.",
        "Pending Mia's rule for 12+ students.",
    ),
    "grade_unrecognized": (
        "Grade didn't match a known grade, so it's kept exactly as written.",
        "Check the value; add a value map in the format config if it's a code.",
    ),
    # --- gender / role -----------------------------------------------------
    "gender_other": (
        "Gender value wasn't a recognized male/female/blank form, so gender is 'Other'.",
        "Check it isn't a typo (raw value is in participants_raw_values.csv).",
    ),
    "role_ambiguous": (
        "Role was just 'Unified', which might mean the sport type rather than the role. "
        "Mapped to Unified Partner.",
        "Confirm with the school if it matters.",
    ),
    "role_unrecognized": (
        "Role value wasn't recognized, so role is Unknown.",
        "Check the value; add a value map in the format config if it's a code.",
    ),
    "role_from_file": (
        "Role was blank on the row and was filled from the file's format config.",
        "Nothing, unless the file mixes athletes and partners.",
    ),
    # --- where the row came from --------------------------------------------
    "parsed_from_text": (
        "Row was read from lines of text in a Word document (not a table), so the name / DOB / "
        "gender split is a best effort. source_row is the line number, counting non-blank lines.",
        "Spot-check against the document.",
    ),
    # --- school year -------------------------------------------------------
    "school_year_missing": (
        "No school year from the row, above the table, the --school-year option, or the file name.",
        "Re-run with --school-year, or put the year in the file name (e.g. '_2025-26').",
    ),
    "school_year_unrecognized": (
        "School year value on the row couldn't be read, so it's kept as written.",
        "Fix the value in the source (format: 2025-26).",
    ),
}

# Why a row was left out of participants_clean.csv. Listed in the report by file and
# row number (never by name) so Mia can trace them.
SKIP_REASONS: dict[str, str] = {
    "no_name": "Row has other details but no name.",
    "one_name_part": "Only one name was given (first and last are both required).",
    "non_student_row": "Looks like a totals/footer line, not a student.",
    "repeated_header": "Row repeats the header row.",
}


def describe(flag: str) -> tuple[str, str]:
    """Return (meaning, action) for a flag. Raises KeyError for unknown flags."""
    return FLAGS[flag]
