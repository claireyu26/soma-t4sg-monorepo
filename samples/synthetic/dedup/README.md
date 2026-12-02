# Dedup test data (FAKE)

Everything here is made up. No real students.

| File | What it is |
| --- | --- |
| `generate_sample.py` | Makes the two files below. Seeded, so re-running gives identical output. |
| `participants_clean.csv` | 500 fake records following the participants_clean contract (`person_id` is blank). **This is the dedup input.** |
| `answer_key.csv` | `record_id, true_person_id, records_for_person, scenario`. **For checking results only. Dedup never reads it, and `true_person_id` is not in the input file.** |
| `evaluation/evaluation.md` | Recall/precision at score cutoffs 3, 5, 7, 9, plus scores by duplicate type. |
| `evaluation/scored_pairs_debug.csv` | Points per signal for every flagged pair and every true duplicate, with `truly_same` and `scenario`. |
| `output/match_candidates.csv`, `output/age_report.xlsx` | What `python -m dedup` produces on this sample (handy for the review app). |

The fake data has 344 real people: 200 with one record, 132 with two, and 12 with three (one per school year).

`scenario` in the answer key says how each record was planted:

- **Planted duplicates (same person, second record changed):** `exact_repeat`, `typo_last`, `typo_first`, `nickname`, `initial_only`, `names_swapped`, `hyphenated_last`, `dob_swapped`, `dob_one_digit`, `dob_estimated`, `dob_missing`, `school_missing`, `gender_unknown`, `typo_and_dob_digit`, `nickname_and_dob_estimated`, `three_years`. The person's first record is labelled `original`.
- **Look-alikes (different people):**
  - `twin`: same last name, DOB and school
  - `common_name`: same first and last name
  - `sibling`: same last name and school
  - `same_name_same_year`: same name and birth year, different county
  - `same_name_same_school`: one DOB missing or estimated
- **Other:** `aged_out` marks two people already over 22 (a minor case for the age report). `original` also covers everyone who appears only once.

Everyday noise is mixed in at random:

- DOB estimated from grade (10/31) or missing
- blank school
- Unknown gender or role
- missing student IDs
- "Last, First" raw names, different DOB formats, "12+" grades

Regenerate and re-check:

```bash
python samples/synthetic/dedup/generate_sample.py
python -m dedup.evaluate samples/synthetic/dedup/participants_clean.csv \
    samples/synthetic/dedup/answer_key.csv --out samples/synthetic/dedup/evaluation/
python -m dedup samples/synthetic/dedup/participants_clean.csv --out samples/synthetic/dedup/output/
```
