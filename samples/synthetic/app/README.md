# Synthetic sample data: review app (SWE 3)

**Every person here is fake.** Names, dates of birth and student IDs were made up by
[generate_app_samples.py](generate_app_samples.py). Schools are fictional; counties are real
Massachusetts counties.

Regenerate (deterministic, so the output is identical every run):

```bash
python samples/synthetic/app/generate_app_samples.py
```

## Files

| File | What it is |
| --- | --- |
| `participants_clean.csv` | 168 contract-valid participant rows. `person_id` is blank (the app fills it). |
| `match_candidates.csv` | 41 scored pairs: 10 high (9-10), 20 medium (5-8), 11 low (1-4). **Rows are shuffled on purpose**, so the app has to do its own sorting. `record_a < record_b` in every row, but treat pairs as unordered. |
| `answer_key.csv` | The correct decision (`same` / `different`) and a scenario label for every pair. For tests only; the app never reads it. |
| `expected_person_groups.csv` | 23 groups of records that should share one `person_id` if every pair is decided as in the answer key. Use this to test the export grouping. |
| `decisions_example.csv` | A small audit log covering `same`, `different` and `undo`. |
| `invalid/` | Deliberately broken files for testing upload validation (see below). |

## Scenarios covered

**High (9-10):** exact repeats across years in different name formats ("LAST, first", uppercase);
the same student ID with a typo in the name; accents (José Peña / Jose Pena); apostrophes (O'Brien / Obrien).

**Chains, the key export test:**
- `H4_chain_closed_*`: Noah Patel has 3 records, and all 3 pairs (A-B, B-C, A-C) are candidates.
- `H4_chain_open_*`: Grace Kim has 3 records, but only A-B and B-C are candidates. **A-C is not.**
  Confirming both pairs must still give all three records one `person_id`.

**Medium (5-8):** nicknames (Michael/Mike, Katherine/Kate); day and month swapped; a DOB 1 digit off;
a feeder school (middle to high); both DOBs estimated; one DOB estimated; a hyphenated last name;
a first initial only; an unmapped school ("KMA"); a gender mismatch; a role mismatch (`M17`, which is
a judgment call to confirm with Mia); DOB missing on both records.
**Look-alikes that should be `different`:** twins with different names; twins with near-identical
names on the same roster (score 8, the hardest case); a common name ("Michael Smith"); different
student IDs in the same district; the same name with DOBs 4 years apart.

**Low (1-4):** same last name only; same school and first initial; sound-alike last names; a shared
3-letter prefix. Also `L4_hidden_true_duplicate`: a real duplicate (the student moved and their last
name changed) that scores only 4, so it is hidden by the default filter.

**Cleaning flags present:** `name_reordered`, `name_split_guess`, `grade_12plus`, `school_from_file`,
`school_missing`, `school_unmapped`, `role_ambiguous`, `dob_implausible`. All roles and genders in
the contract appear, and there are 10 schools in 7 counties plus some rows with a blank school,
which is useful for the school filter.

## `decisions_example.csv`: expected state after replay

This assumes `undo` reverts the most recent active decision for that pair (to be confirmed by the team).

| Pair (scenario) | Log rows | Final state |
| --- | --- | --- |
| `H1_exact_repeat_last_first_format` | same | **same** |
| `M12_twins_different_names` | different | **different** (must not reappear in the queue) |
| `M1_nickname` | same, undo | **pending** (back in the queue) |
| `M3_dob_day_month_swapped` | different, undo, same | **same** |
| `H4_chain_open_ab` | same | **same** |

## `invalid/`: each file should be rejected with a clear message

| File | Problem |
| --- | --- |
| `participants_missing_column.csv` | The `name_key` column is missing |
| `participants_bad_values.csv` | role `Athlet`, dob `03/14/2008`, dob_is_estimated `yes`, gender `M` |
| `participants_duplicate_record_id.csv` | Two rows share one `record_id` |
| `match_candidates_bad_score.csv` | Scores of `11`, `7.5`, `0` and blank |
| `match_candidates_unknown_record.csv` | `record_b` is not in the participants file |
| `match_candidates_self_pair.csv` | A record is paired with itself |

The `invalid/match_candidates_*` files refer to the first records of `participants_clean.csv`, so
upload them together with that file.
