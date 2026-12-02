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
| `run2/` | A second set: the pipeline's next run, for testing re-uploads (see below). |
| `collision/` | The first set with every record ID given to a different student (see below). |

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

## `run2/`: the pipeline's next run

A second set that looks like running ingest and dedup again a year later. Use it to test
re-uploading in the middle of reviewing.

- **Record IDs don't change.** All 163 records that are still there keep their IDs, so decisions
  carry over.
- **33 new records** from two 2026-27 rosters (Special Games 2027, Unified Basketball 2027), IDs
  `rec_000169` and up. 13 are part of new pairs and 20 are singletons.
- **5 records are gone** (listed in `removed_records.csv`). One is Ava Lopez, so the twins pair
  `M12` disappears, along with its decision in `decisions_example.csv`.
- **Two pairs were rescored,** as if dedup's weights were tuned: `M1_nickname` 8 → 9 and
  `M16_same_name_dob_far_apart` 5 → 4 (now hidden by the default filter).
- **11 new pairs** (scenarios starting with `R2_`): returning students matching their old records,
  a student who moved counties, a record whose DOB is now known, a third "Michael Smith", a
  same-DOB look-alike, new twins, and a duplicate between the two new rosters.
- **Grace Kim gets a 4th record.** Her group grows from 3 to 4, and her `person_id` should stay the
  same as after the first set.

Totals: 196 records, 51 pairs, 24 expected groups. It has its own `answer_key.csv` and
`expected_person_groups.csv`.

To try it in the app: upload the first set, decide a few pairs (including the Lopez twins), then
upload `run2/`. The Upload page warns that 1 past decision refers to records not in the new file,
earlier decisions stay applied, and the new pairs show up in the queue.

## `collision/`: record IDs reused for different students

The same 168 students and 41 pairs as the first set, but every record ID now belongs to a different
student, as if the importer numbered rows from `rec_000001` on every run. It's contract-valid, so
upload checks pass; the danger is that old decisions would quietly apply to the wrong people.

To try it: upload the first set and decide some pairs, then upload `collision/`. The Upload page
should warn that the decided pairs now belong to different students. After uploading, the queue shows
all 41 pairs as pending, the decision log marks the earlier decisions "Made on different data, not
applied", and the export doesn't merge anyone based on them.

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
