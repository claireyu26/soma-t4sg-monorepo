# SOMA Schools Data Pipeline

Harvard Tech for Social Good × Special Olympics Massachusetts (SOMA)

This project cleans school participation rosters, finds duplicate student records, and gives SOMA staff a web app to review those duplicates. The result is a clean export for SOMA's Tableau "Schools Database" dashboard.

> **⚠️ This repo must never contain real student data.** Names, dates of birth and student IDs are PII. Use only the synthetic sample data in `samples/`. See [Security](#security) before you do anything else.

---

## What it does

```
raw rosters ──► ingest/ ──► participants_clean.csv ──► dedup/ ──► match_candidates.csv ──► app/ ──► final_export.xlsx ──► Tableau
 (xlsx, csv,     clean +                                 score       + age report              review,
  templates)     standardize                             1–10                                  confirm, export
```

| Part | Folder | What it does | MVP |
| --- | --- | --- | --- |
| Ingest | `ingest/` | Imports rosters in many formats, maps columns per school, applies cleaning rules, writes one standard table + a cleaning report | MVP 0 |
| Dedup | `dedup/` | Scores likely duplicate pairs 1–10 with plain-English reasons; age analysis | MVP 0 |
| Review app | `app/` | Login, review queue (Same / Different / Skip), audit log, undo, export with `person_id` | MVP 1 |

**Nothing is lost.** A "merge" only gives records the same `person_id`, and every decision can be undone. Records a
reviewer deletes (e.g. a teacher on a roster) are kept aside and can be restored.

---

## Repo structure

```
soma-t4sg-monorepo/
├── contract/          # Shared file formats all three parts read/write (change only with team agreement)
├── ingest/            # SWE 1: importer + cleaning
│   └── configs/       # One column-mapping config per school format
├── dedup/             # SWE 2: matching engine + age analysis
│   └── config         # Match weights and score cutoffs
├── app/               # SWE 3: review web app + export
├── samples/
│   └── synthetic/     # FAKE data only (the only place data files are allowed)
├── output/            # Generated files (git-ignored)
└── README.md
```

---

## Prerequisites

- Git
- Python 3.11+ (for `ingest/` and `dedup/`)
- The review app's requirements depend on the framework chosen (Streamlit or Next.js). See `app/README.md`.
- A signed SOMA tech/security policy (required before any access to real data)

---

## Setup

```bash
git clone <repo URL>
cd soma-t4sg-monorepo

# Python environment for ingest + dedup
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r ingest/requirements.txt -r dedup/requirements.txt
```

Copy the environment template and fill in values (never commit `.env`):

```bash
cp .env.example .env
```

---

## Running the pipeline (on synthetic data)

> Command names below are the agreed interface. Each folder's README has the exact flags once built.

**1. Clean the rosters**

```bash
python -m ingest samples/synthetic/rosters/ --out output/
# → output/participants_clean.csv
# → output/cleaning_report (rows in/out, flags, unmapped schools)
```

**2. Score duplicates and run age analysis**

```bash
python -m dedup output/participants_clean.csv --out output/
# → output/match_candidates.csv
# → output/age_report
```

**3. Review and export**

Start the review app (see `app/README.md` for the exact command), log in, upload `participants_clean.csv` and `match_candidates.csv`, review pairs, then download `final_export.xlsx`.

**Run tests**

```bash
pytest ingest dedup
```

---

## Data contract

All three parts talk only through these files (full definitions in `contract/`):

| File | Produced by | Columns |
| --- | --- | --- |
| `participants_clean.csv` | ingest | record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags, person_id |
| `match_candidates.csv` | dedup | record_a, record_b, score (1–10), reasons |
| `decisions.csv` | app | record_a, record_b, decision (same / different / undo), reviewed_by, reviewed_at |
| `final_export.xlsx` | app | participants_clean columns + person_id, then `event_name`, `sport_name`, `school_district` (typed on the app's Upload page) |

Conventions: dates `YYYY-MM-DD`; role = `Athlete` / `Unified Partner` / `Unknown`; gender = `Male` / `Female` / `Other` / `Unknown`; multiple flags separated by `;`. A DOB built from grade only uses the 10/31 placeholder and has `dob_is_estimated = true`.

---

## Common tasks

**Add a new school roster format:** add a column-mapping config in `ingest/configs/`. No code change should be needed. See `ingest/README.md`.

**Add a school abbreviation:** see [School name standardization](#school-name-standardization) below.

**Change how merged records' values are chosen (e.g. "Athlete" vs "Unified Partner"):** see "Merge conflicts" in
[`app/README.md`](app/README.md#merge-conflicts-which-value-to-keep).

### School name standardization

Every school value in a roster ("BHS", "Brighton High", "Madison Park") is looked up in one CSV and replaced by the
official name and county:

**File:** [`ingest/reference/school_aliases.csv`](ingest/reference/school_aliases.csv)

| Column | Required | Meaning |
| --- | --- | --- |
| `raw_value` | yes | The text as schools write it. Case, periods, apostrophes and extra spaces don't matter (`B.H.S.` = `bhs`). |
| `school_name` | yes | The official name to use. Official names also match themselves, so you don't need a `Brockton High School,Brockton High School` row. |
| `county` | yes (may be blank) | Fills the `county` column. |
| `district` | no | Limits the row to one district, for abbreviations that mean different schools in different places (`BHS` is Bellingham High in Bellingham, Brockton High in Brockton). Leave blank for statewide. |
| `notes` | no | Anything; ignored. |

To add or fix a mapping, add or edit a row (in Excel: Save As **CSV UTF-8**), for example
`Brockton HS,Brockton High School,Plymouth,,`. One raw value can't map to two different schools in the same district:
ingest refuses the whole table and says which line is wrong. Commit the change.

**How it's loaded:**
- **Ingest (command line):** `ingest/pipeline.py` reads it (via `SchoolAliases.load()` in `ingest/rules/schools.py`)
  at the start of every run. Use `--aliases other.csv` to try a different table.
- **Review app:** on every upload, `app/src/lib/dataset.ts` reads the CSV from disk, adds the matches reviewers made on the
  app's **Schools** page (stored in the database table `school_aliases`), and passes the combined table to ingest. The
  Schools page reads it too, for its list of official schools. A district typed on the Upload page is used to read
  district-only rows.

**Does the app need a restart?** No. The file is read fresh on every upload:
- Running locally (`npm run dev` / `npm start`): the next upload uses your edit straight away.
- Deployed on Render: the CSV is built into the app's image, so **commit and push** the change. Render redeploys on its
  own (a few minutes); nothing to restart by hand.

Records already in the app aren't re-cleaned when the file changes. To update them, upload their roster again, or match
the school on the app's Schools page (which also fixes existing records). For one-off matches the Schools page alone is
enough. Copy those matches into this CSV now and then, so ingest run by hand uses them too.

The file stays in `ingest/reference/` on purpose: data files elsewhere are git-ignored (see [Security](#security)), and
the app and the Docker image expect it there.

**Tune duplicate matching:** edit weights and cutoffs in the `dedup/` config. Starting cutoffs: 9–10 = likely same, 5–8 = review, 1–4 = hidden. These are tunable.

---

## Security

1. Sign SOMA's tech/security policy before accessing any real data.
2. **No real data in this repo, ever:** no rosters, exports, or screenshots of real records. Git history keeps everything, so deleting a file afterward doesn't remove it.
3. Data files (`*.xlsx`, `*.csv`, `*.pdf`, `*.docx`, …) and `output/` are git-ignored everywhere except `samples/synthetic/` and two non-PII reference folders (`ingest/reference/` for the school alias table, `ingest/templates/` for the blank roster template). Don't override this.
4. Real data only on SOMA-approved storage. Never on personal laptops, email, Slack, Notion, or AI tools.
5. Secrets go in `.env` (git-ignored), never in code.
6. Nothing in this project writes to Salesforce.

If real data is ever committed by accident, **tell the PM immediately**. Don't try to fix it quietly.

---

## Contributing

- Work in your own folder, on a branch (`swe1/ingest-…`, `swe2/dedup-…`, `swe3/app-…`).
- Open a pull request into `main`; at least one teammate reviews.
- Don't import another part's code. Talk through the contract files only.
- Changes to `contract/` need agreement from all three SWEs and the PM.

---

## Team

- **PM:** Snow
- **SWEs:** SWE 1 (ingest), SWE 2 (dedup), SWE 3 (app)
- **Client contacts (SOMA):** Kevin Crossman (project owner), Mia / Amelia Coutts (data analyst, main user)
