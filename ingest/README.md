# ingest: roster importer and cleaning pipeline (SWE 1)

Turns school rosters into one contract-valid `participants_clean.csv`, plus a cleaning
report telling Mia what needs her attention. **It reads each roster's layout by itself.**
There are no per-school header lists to maintain: a roster format ingest has never seen
usually imports with no setup.

```bash
python -m ingest samples/synthetic/rosters/ --out output/
```

```
Imported 7 of 7 file(s) (15 roster table(s)): 348 rows in, 345 rows out.
  Bellingham - BMR Traditional Day Games.xlsx#Bellingham  40 in / 39 out  [config: bellingham]
  Brockton SDG.xlsx#MS and HS  43 in / 43 out  [config: brockton_sdg]
  UCS Unified Sports Registration.xlsx#BHS  21 in / 21 out
  ...
  (no roster in UCS Unified Sports Registration.xlsx#Deadlines and Overview, skipped)
Wrote:
  output/participants_clean.csv
  output/participants_raw_values.csv
  output/cleaning_report.md
```

> **No real data in this repo.** Everything in `samples/synthetic/` is made up. Run on real
> rosters only on SOMA-approved storage, with `--out` pointing there too.

---

## Setup and tests

Python 3.11+ (tested on 3.12 and 3.15). From the repo root:

```bash
python -m venv .venv
source .venv/bin/activate              # Windows: .venv\Scripts\activate
pip install -r ingest/requirements.txt # openpyxl + pytest; no pandas needed

pytest ingest                          # about 3 seconds
```

## Command

```
python -m ingest <roster folder> [--out output/] [--school-year 2025-26] [--district Brockton]
                 [--configs ingest/configs] [--aliases ingest/reference/school_aliases.csv]
                 [--today YYYY-MM-DD]
```

| Option | What it does |
| --- | --- |
| `<roster folder>` | Every roster file in it (and subfolders). Hidden files, Office `~$` lock files and `.txt`/`.md` notes are skipped. |
| `--out` | Where the three output files go. Default `output/` (git-ignored). |
| `--school-year` | School year for rosters that don't say. A year or date written in the file wins over this. |
| `--district` | District for files whose format config doesn't name one, so district-only school abbreviations (`BHS` in Brockton) are read. The review app passes the School district typed on its Upload page. |
| `--configs` | Folder of optional format configs. Default `ingest/configs/`. |
| `--aliases` | School alias table. Default `ingest/reference/school_aliases.csv`. |
| `--today` | Date to check ages against. Default today; tests pin it so they don't break next year. |

Exit codes: `0` all files imported, `2` some files couldn't be imported (output still
written, reasons in the report), `1` setup problem (bad config, missing folder). A file that
can't be read for any reason, including an unexpected error, is reported as not imported and
the rest of the folder still goes in (the traceback goes to stderr).

## Outputs

| File | What it is | Who reads it |
| --- | --- | --- |
| `participants_clean.csv` | One row per student per roster, exactly the contract columns (see below). `person_id` is left blank for dedup to fill. | dedup (SWE 2), review app (SWE 3) |
| `participants_raw_values.csv` | Raw grade, gender, role, event and school-year values, joined on `record_id`. The contract only has raw columns for name, DOB and school, but the plan says every cleaned field keeps its raw value, so the rest go here. | Mia, when auditing a change |
| `cleaning_report.md` | Rows in/out, **how each table's columns were read**, warnings, count per flag, school values to add to the alias table, rows left out. **Contains no student names, DOBs or IDs**; rows are referenced by file and row number. | Mia, the team |

### participants_clean.csv columns

`record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw,
grade, gender, role, school_name, school_raw, county, student_id, event, school_year,
source_file, source_row, cleaning_flags, person_id`

- Dates are `YYYY-MM-DD`. `dob_is_estimated` is `true` / `false`.
- `gender`: `Male` / `Female` / `Other` / `Unknown`. `role`: `Athlete` / `Unified Partner` / `Unknown`.
- `cleaning_flags`: flag names separated by `;` (see [Flags](#flags)).
- `source_file` is the file's path inside the roster folder. When a file has more than one tab or
  table, it ends in `#<tab name>` (`Brockton SDG.xlsx#Elem`) or `#table 1` / `#text` for Word.
- `source_row` is the row number you'd see in Excel (header rows included). For Word tables it's
  the row in that table; for Word text, the line number counting non-blank lines.
- `record_id` is `rec_` + a hash of `source_file` and `source_row`. It stays **the same every time
  ingest is re-run on the same files**, so review decisions keyed on record ids survive a re-run
  (for example, after Mia adds a school alias). It contains no PII.
- The file is plain UTF-8 (no BOM) so Python's `csv`, pandas and JS parsers all read the header
  cleanly. Excel may show accents oddly when opening the CSV directly; the app's xlsx export is
  the Excel-facing file.

Check any file against the contract (handy for SWE 2 and SWE 3 at integration):

```bash
python -m ingest.contract output/participants_clean.csv
```

---

## How ingest reads a roster

Nothing here is per-school. It's the same for every file (code: `detect.py`, `readers.py`).

1. **Every table in the file.** Every Excel tab, the CSV itself, and every table in a Word document.
   Tabs with no roster in them (an instructions tab) are skipped and listed in the report.
2. **Find the header row.** Within the first 30 rows, it picks the row that names the most roster
   fields and includes a name column. Title rows, blank rows and boxes like "School Name:" above
   the table are fine, and so is a blank row under the header.
3. **Recognize each column from its header,** ignoring case and punctuation. For example:
   - name: `Name`, `Student Name`, `Athlete Name`, `LAST NAME, FIRST NAME`, or `Student First Name` + `Student Last Name`
   - DOB: `DOB`, `D.O.B`, `Date of Birth (MM/DD/YY)`, `Birthdate`, `Birthday`
   - grade: `Grade`, `GR`, `Gr.`; gender: `Gender`, `Sex`, `M/F`
   - role: `Athlete or Partner`, `ATH/UP`, `Role (Athlete or Unified Partner)`
   - school: `School`, `School Name`; student ID: `Student ID`, `STUDENT ID #`, `SASID`
   - event: `Sport`, `Event`, `Program`; school year: `School Year`

   Columns we never keep are never mapped, even when they contain a field word: teacher (incl.
   "Classroom Teacher Name (First, Last)"), parent/guardian, phone, email, address, shirt size,
   medical, notes, homeroom, timestamp, "Participate in ...", age.
4. **Recognize unlabeled columns from their contents.** If a column has a blank or unfamiliar
   header, it's checked for real dates of birth (80%+ of values), M/F (90%+), Athlete/Partner codes
   (90%+) or grades (90%+). Bare numbers never count as dates (they could be IDs), and a
   1, 2, 3, ... counter never counts as grades.
5. **Read what's written above the table.** `School Name:` fills the school for the whole table
   (flagged `school_from_file`). `Unified Sport Program:` or `Sport:` fills the event. A school year
   ("ROSTER 2025-2026") or a date ("Event Date 5/28/2026", "Rosters DUE 3/16/26") gives the school
   year: Aug–Dec dates belong to that fall's school year, Jan–Jul dates to the previous fall's.
6. **Cross-check tab names.** In a workbook with one tab per school, if a tab's name and its
   School Name box look like different schools (tab "Byam Elementary" says "McCarthy Middle
   School"), the rows are flagged `school_sheet_mismatch` and the report warns.
7. **Word documents:** tables are read like spreadsheets. Students written as lines of text are
   read too, in any of these shapes. Rows read this way are flagged `parsed_from_text`.

   ```
   Caleb Thornton - Male 3/22/11          Kwame Adjei   11/30/2019   Male
   Nolan Brisco M  7/21/2009             Ronan Fairley (male) 08/27/2009
   Rafael Ochoa Medina      <- name, DOB and gender on separate lines
   2/17/2023
   Male
   ```

   Lines without a date (titles, class headings, "Total of 76 participants") are skipped.

**Check the report's "How columns were read" table whenever a new format comes in.** It shows,
for every table, which header each field came from, which came from contents or from above the
table, and which columns weren't kept.

Supported files: `.xlsx`/`.xlsm` (Excel and Google Sheets downloads), `.csv`/`.tsv` (UTF-8 or
Excel's Windows encoding), `.docx`. **PDFs and paper forms** are typed or pasted into a copy of
`ingest/templates/roster_template.csv` (no OCR or PDF extraction this round). **Old `.xls`/`.doc`
files** need Save As `.xlsx`/`.docx`. Unsupported files are listed under *Files not imported*
with what to do; they don't stop the run.

## Format configs (optional)

Most rosters need no config. A config in `ingest/configs/` is for things the file itself can't
tell us, and is matched to files by name:

| Config | Files | Why it exists |
| --- | --- | --- |
| `bellingham.toml` | `*bellingham*` | District = Bellingham, so `BHS` means Bellingham High |
| `brockton_sdg.toml` | `*brockton*` | District = Brockton (`BHS` = Brockton High); event "Brockton SDG" |
| `boston_special_games.toml` | `*boston*` | District = Boston; event "Boston Special Games" |
| `bico_bowling.toml` | `*bico*` | School, event and role for the whole file (the Word doc only says them in a sentence) |

Every setting, all optional except `file_patterns`:

```toml
name = "lakeside"                       # shown in the report (default: file name)
district = "Lakeside"                   # which district's rows in the alias table apply

[match]
file_patterns = ["*lakeside*"]          # file-name globs, case-insensitive (required)

[read]
sheet = "Roster"                        # only read this tab (default: every tab)
header_row = 3                          # force the header row (default: found automatically)

[columns]                               # force a column if detection ever gets one wrong
dob = "Birthday Info"                   # field = "Header" or ["Header", "Other spelling"]

[defaults]                              # for the whole file, used when the row is blank
school = "Lakeside Collaborative"       # -> flagged school_from_file
event = "Lakeside Bocce"
role = "Athlete"                        # only if the whole file is one role -> role_from_file

[options]
name_order = "last_first"               # one name column with no commas, written "RIVERA JORDAN"
dob_1031_is_placeholder = true          # 10/31 DOBs in this file are Mia's old placeholders

[value_maps.role]                       # codes only this format uses (gender, role, grade)
S = "Athlete"
```

`[columns]` fields: `full_name`, `first_name`, `last_name`, `dob`, `grade`, `gender`, `role`,
`school`, `student_id`, `event`, `school_year`. Typos in keys are errors, not silently ignored.

### When a new roster format arrives

1. Drop it in the roster folder and run ingest.
2. Read the report's **How columns were read** table for that file. If every field you expect
   was found, you're done.
3. If something's off: if it's a missing header spelling that other schools will use too, add
   it to `classify_header` in `detect.py` and add a test to `tests/test_detect.py`. If it's
   specific to this format, add a config with a `[columns]` override, district, or defaults.
4. Add a synthetic copy of the format (made-up people only) to the generator, so it stays tested.

## School alias table

`ingest/reference/school_aliases.csv` has columns `raw_value, school_name, county`, plus
optional `district` and `notes`. Every school value on a roster is looked up there, ignoring
case, periods and extra spaces (`B.H.S.` = `bhs`).

- **Districts:** the same abbreviation means different schools in different districts. In the
  example rosters, `BHS` is Bellingham High in Bellingham's and Brockton High in Brockton's. A row
  with a `district` only applies to files whose config names that district. Rows without a district
  apply everywhere. With no district, `BHS` stays unmapped rather than being guessed.
- **Official names match themselves,** statewide, unless two districts have a school with the same
  name (then only within the district). Pasting in the School + County Filter list covers full names.
- **We don't guess** abbreviations. Unknown values keep `school_raw`, get a blank `school_name` and
  `county`, are flagged `school_unmapped`, and are listed in the report with row counts. Mia adds
  them and re-runs; `record_id`s don't change.
- If one raw value maps to two schools in the same district, ingest stops and says which lines conflict.
- **The current table is placeholder data for the synthetic samples** (see its `notes` column).
  Replace it with Mia's confirmed list before real use. School names aren't PII, so the table is
  committed (`.gitignore` allows `ingest/reference/*.csv`).

## School year and event

**School year** (`2025-26`), first match wins:
1. a school-year column on the row
2. a school year or date written above the table
3. `--school-year`
4. the file name (`_2025-26`, `2025-2026`, `fall_2025`, `spring 2026`)

The report shows which one each table used. It matters because the 10/31 DOB placeholder needs
it. With none, rows get `school_year_missing`, and grade-only rows can't get an estimated DOB
(`dob_missing`). The Bellingham example has no year anywhere, so run it with `--school-year`.

**Event:** the row's event column (e.g. `Sport`), else a program/sport box above the table,
else the config's `[defaults] event`.

---

## Cleaning rules

The golden rule: keep the raw value next to the cleaned one, and flag whenever a rule guesses or fails.

| Field | Rule |
| --- | --- |
| **Name** | Trim and collapse spaces; strip `*`, digits, list numbers (`1.`), stray commas. A nickname in parentheses or quotes (`Gerald (Gus) Whitman`) is taken out and flagged; it stays in `full_name_raw`. "Last, First" splits on the comma, and "First Last" on the space. **3+ words with no comma: the first word is the first name and the rest is the last name**, flagged as a guess. In real rosters these are mostly two surnames ("Mateo Pires Barbosa"). Not flagged when the second word starts a surname (`Dos Santos`, `De La Cruz`, `Saint Germain`, `St Lot`) or the last word is a suffix (`Jr`, `III`, `Junior`). ALL CAPS and all-lowercase names are title-cased (`o'brien` → `O'Brien`, `MCCARTHY` → `McCarthy`); mixed case like `McDonald` or `JoVanni` is kept as written. Nicknames are never "fixed". |
| **name_key** | `first last`, lowercase, accents removed, apostrophes removed, hyphens become spaces: `José O'Brien` → `jose obrien`. For matching only. |
| **DOB** | Accepts `3/14/2008`, `03-14-08`, `2008-03-14`, `March 14 2008`, `Mar 14, 2008`, `14-Mar-2008`, `20080314`, Excel date cells and Excel serial numbers (`39521`). US month-first is assumed when ambiguous. If the first number is over 12, the date is read day-first **and flagged**; it's never swapped silently. 2-digit years: `19YY` if YY is after this year's two digits, else `20YY` (flagged). Age today outside 3–30: kept, flagged `dob_implausible` (catches DOBs typed with this year). Unreadable values (`#VALUE!`, `04/02/20031`) keep `dob_raw` and are flagged. |
| **DOB placeholder** | No usable DOB but a known grade: `10/31` of (fall year − grade − 5), `dob_is_estimated = true`. A 12th grader in 2025-26 gets `2008-10-31`; K counts as 0 and PK as −1. `12+`/`Post Grad` get no estimate. |
| **Grade** | Kept as text. `K`/`Kindergarten` → `K`; `9th`/`Grade 9`/`09`/`9.0`/`Freshman` → `9`. `12+` is kept as-is, and `Post Grad`/`Transition` are kept as written; both are flagged `grade_12plus`. Anything else (`SP`, `14`) is kept as written and flagged. |
| **Gender** | `M`/`Male`/`Boy` → Male; `F`/`Female`/`Girl` → Female; blank/`N/A`/`Unknown`/`Prefer not to say` → Unknown; anything else → Other (flagged, so typos get caught). Never guessed from names: rosters with no gender column get Unknown. |
| **Role** | `Athlete`/`ATH`/`A`/`SO Athlete` → Athlete; `Unified Partner`/`Partner`/`UP`/`P`/`Peer` → Unified Partner (any case); `Unified` alone → Unified Partner + `role_ambiguous`; blank → Unknown; anything else → Unknown + flagged. Never inferred from other fields. |
| **School** | Through the alias table (above). Blank: filled from a School Name box or the config (flagged), else flagged `school_missing`. |
| **Student ID** | Trimmed, kept as text (`104233`, not `104233.0`). |
| **Other columns** | Never stored. Each table's dropped headers are listed in the report. |

### Rows left out

These rows aren't written to `participants_clean.csv`. They're listed in the report by file and row number:

- **no name** (details but a blank name) and **only one name** (`Jordan`): the contract requires
  both `first_name` and `last_name`. Fix in the source and re-run.
- **totals/footer lines** (`TOTAL: 55`) and **repeated header rows**.

Completely blank rows are ignored.

### Flags

| Flag | Meaning | What to do |
|---|---|---|
| `name_reordered` | Name was written last-name-first (e.g. 'Rivera, Jordan') and was split that way. | Nothing usually. Spot-check if the split looks odd. |
| `name_split_guess` | Name had 3+ words and no comma, so the split is a guess: first word = first name, the rest = last name ('Mateo Pires Barbosa' -> Lucas / Pires Barbosa; 'Mary Ann Smith' -> Mary / Ann Smith). | Check first_name / last_name against full_name_raw. |
| `name_nickname_in_parens` | A nickname in parentheses or quotes was taken out of the name (e.g. 'Gerald (Gus) Whitman'). It's still in full_name_raw. | Nothing. Dedup can use full_name_raw to match the nickname. |
| `name_chars_removed` | Stray characters were removed from the name (*, digits, list numbers like '1.', extra commas or symbols). | Spot-check against full_name_raw. |
| `school_from_file` | School was blank on the row and was filled in for the whole table: from a 'School Name:' box above the table, or the format config. | Nothing, unless the table wasn't really all one school. |
| `school_sheet_mismatch` | The tab's name and the 'School Name:' written on that tab look like different schools (e.g. tab 'Byam Elementary' says 'McCarthy Middle School'). The School Name was used. | Check which is right and fix the roster. |
| `school_missing` | No school on the row and none set for the file. | Fill in from the source if known. |
| `school_unmapped` | School value isn't in the school alias table, so school_name and county are blank. The original is in school_raw. | Add the value to ingest/reference/school_aliases.csv and re-run. |
| `dob_2digit_year` | DOB had a 2-digit year. Century chosen by rule: 19YY if YY is after this year, else 20YY. | Nothing usually. dob_implausible is also added if the result looks wrong. |
| `dob_day_month_swapped` | DOB's first number was over 12, so it was read as day/month/year instead of the usual US month/day/year. | Confirm the date if possible. |
| `dob_unparsed` | DOB couldn't be read. The original is in dob_raw. | Fix in the source roster, or leave it if the 10/31 estimate is good enough. |
| `dob_implausible` | DOB gives an age outside 3 to 30 today. The value is kept as-is. | Check for a typo in the year. |
| `dob_estimated_from_grade` | No usable DOB, so dob is the 10/31 placeholder worked out from grade and school year (dob_is_estimated = true). | Nothing. Estimated DOBs are weak evidence in dedup and kept out of age analysis. |
| `dob_missing` | No DOB, and no estimate was possible (grade or school year missing or unclear). | Fill in from the source if known. |
| `dob_1031_assumed_placeholder` | DOB is 10/31 in a file whose config says 10/31 dates are placeholders (e.g. older master workbook tabs), so it's marked estimated. | Nothing, unless this student really was born on 10/31. |
| `grade_12plus` | Grade is '12+' or another post-12th value ('Post Grad', 'Transition'). Kept as written; no DOB estimate made from it. | Pending Mia's rule for 12+ students. |
| `grade_unrecognized` | Grade didn't match a known grade, so it's kept exactly as written. | Check the value; add a value map in the format config if it's a code. |
| `gender_other` | Gender value wasn't a recognized male/female/blank form, so gender is 'Other'. | Check it isn't a typo (raw value is in participants_raw_values.csv). |
| `role_ambiguous` | Role was just 'Unified', which might mean the sport type rather than the role. Mapped to Unified Partner. | Confirm with the school if it matters. |
| `role_unrecognized` | Role value wasn't recognized, so role is Unknown. | Check the value; add a value map in the format config if it's a code. |
| `role_from_file` | Role was blank on the row and was filled from the file's format config. | Nothing, unless the file mixes athletes and partners. |
| `parsed_from_text` | Row was read from lines of text in a Word document (not a table), so the name / DOB / gender split is a best effort. source_row is the line number, counting non-blank lines. | Spot-check against the document. |
| `school_year_missing` | No school year from the row, above the table, the --school-year option, or the file name. | Re-run with --school-year, or put the year in the file name (e.g. '_2025-26'). |
| `school_year_unrecognized` | School year value on the row couldn't be read, so it's kept as written. | Fix the value in the source (format: 2025-26). |

(Source of truth: `ingest/flags.py`. A test fails if a flag is missing from this table.)

---

## Decisions to confirm

Choices made where the plan left room, or where real rosters disagreed with it. Each is easy to change.

| Decision | Why | Confirm with |
| --- | --- | --- |
| 3+ word names without a comma: **first word = first name**, rest = last name (flagged). | The plan said "split on the last space", but in the example rosters most such names are two surnames ("Daniela Vaz Correia"). `name_key` is the same either way. | Mia |
| `Post Grad` / `Transition` treated like `12+` (no DOB estimate); `SP` kept and flagged. | Seen in the Brockton example; meaning unconfirmed. | Mia |
| `P` in a role column = Unified Partner. | Role mapping only ever runs on the role column (Athlete/Partner header). | Mia |
| The school year comes from dates written above the table (event date, roster due date). | Both UCS and Brockton examples say the date but not the school year. | Mia |
| Tab name vs School Name disagreement: School Name is used, rows flagged. | Two of seven tabs in the UCS example had copy-pasted School Name boxes. | Mia |
| Rows with only one name part are left out (and listed), not written with a blank last name. | Contract marks `first_name` and `last_name` required. | Team (contract) |
| Raw grade/gender/role/event/school-year go in `participants_raw_values.csv`, not new columns. | Contract columns are frozen; plan also says every field keeps its raw value. | Team (contract) |
| `record_id` is a stable hash (`rec_3f9a2c1b7d`), not a counter (`rec_000123`). | Re-running ingest must not change ids the review app has decisions for. | SWE 3 |
| Unmapped school → `school_name` blank (raw kept in `school_raw`). | Keeps non-official names out of Tableau. Dedup can fall back to `school_raw`. | SWE 2, Mia |
| Gender `Other` for unrecognized values; `X` counts as Other, not Unknown. | Massachusetts uses X as a gender marker. | Mia (Tableau categories) |

---

## Synthetic data

`samples/synthetic/rosters/` holds seven fake rosters, generated by
`python -m ingest.synthetic.generate_rosters`: **323 made-up people in 346 student rows**. All the
names, teachers, contacts, phone numbers (555-01xx) and emails (example.org) are made up. It's
deterministic (fixed seed).

Each file copies the layout of an example roster SOMA sent, mistakes included:

| File | Copies |
| --- | --- |
| `Bellingham - BMR Traditional Day Games.xlsx` | Two tabs of Name / School / Grade; "First Last" with trailing spaces vs "Last, First"; school codes and blanks; grade `14`; no DOB, gender, role or school year |
| `Brockton SDG.xlsx` | Two tabs; event date in a title row; header on row 3; blank row 4; teacher column; `(Nickname)` names; two-surname names; `SP` / `Post Grad`; stray keystrokes beside the table |
| `UCS Unified Sports Registration.xlsx` | Instructions tab plus one tab per school; School Name / program / due date in boxes above a row-10 header; a tab with no genders; a tab whose School Name was copied from another tab; one with a teacher's name as the school; a DOB typed with this year; a broken date cell |
| `Mark Hoyle Elem UGD 26 roster - SOMA reg.csv` | The same UCS form saved as CSV; text DOBs; M/F; Athlete/Partner; twins |
| `BICO Bowling 2025-26.docx` | Word: title, class headings, students as lines of text in five styles (incl. name/DOB/gender on separate lines), two tables, a `20024` year typo |
| `boston_special_games_2025-26_typed.csv` | **Not seen yet; our guess** at typed Boston paper forms: ALL CAPS, 2-digit years, student IDs, A/P |
| `es_brown_bowling_2025-26_from_pdf.csv` | The hand-entry template filled in from a PDF |

It also plants the same students across and within files (exact, nickname, typo, missing DOB,
swapped DOB, a two-surname name written with one surname) and look-alikes (twins with the same
DOB, two different "Michael Smith"s at two different `BHS`es).
`samples/synthetic/rosters_answer_key.csv` maps every `(source_file, source_row)` to a true person
id, for scoring the full ingest → dedup chain at integration.

## Code map

```
ingest/
├── __main__.py, cli.py     # python -m ingest ...
├── pipeline.py             # files → tables → detect layout → clean rows → write outputs
├── readers.py              # xlsx (every tab), CSV (UTF-8 / cp1252), docx (tables + text)
├── detect.py               # find the header row; recognize columns by header or contents; info above the table
├── text_roster.py          # students written as lines of text (Word)
├── configs.py              # optional per-format configs
├── clean.py                # one roster row → one contract row (applies every rule)
├── rules/                  # one module per field, pure functions: raw value in, value + flags out
│   ├── names.py  dates.py  grades.py  categories.py (gender, role)  schools.py  school_year.py
├── flags.py                # every flag + plain-English meaning (feeds report and README)
├── contract.py             # participants_clean columns, allowed values, validator
├── report.py               # cleaning_report.md
├── configs/*.toml          # optional, one per format that needs one
├── reference/school_aliases.csv
├── templates/roster_template.csv
├── synthetic/generate_rosters.py
└── tests/
```
