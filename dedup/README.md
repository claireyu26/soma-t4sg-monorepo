# dedup: duplicate scoring + age analysis (SWE 2)

Takes any contract-valid `participants_clean.csv` and writes:

| File | What it is |
| --- | --- |
| `match_candidates.csv` | Likely duplicate pairs: `record_a, record_b, score, reasons` (contract file for the review app). Score is a whole number 1-10; reasons are plain English. |
| `age_report.xlsx` | Counts by age band and role, people aging out soon, estimated DOBs shown separately. |
| `match_candidates_debug.csv` | Only with `--debug`: every compared pair with the points from each signal, for tuning. Not part of the contract. |

Nothing is merged or deleted here. Dedup only suggests pairs; Mia and Kevin decide in the review app.

## Run it

```bash
pip install -r dedup/requirements.txt        # Python 3.11+

python -m dedup output/participants_clean.csv --out output/
python -m dedup output/participants_clean.csv --out output/ --debug            # + points per signal
python -m dedup output/participants_clean.csv --out output/ --config my.toml   # try other settings

pytest dedup
```

Try it on the fake data:

```bash
python -m dedup samples/synthetic/dedup/participants_clean.csv --out output/
```

The input is checked first. Missing contract columns or a repeated `record_id` stop the run with a clear error. Small value problems (a DOB that isn't `YYYY-MM-DD`, an unknown gender) print a warning, and that value is treated as missing. Extra columns are ignored.

## How a pair is scored

1. **Blocking.** Only pairs that share at least one block key are compared: same birth year, same first 3 letters of last name, same student ID, or same school + first initial. On the sample, blocking keeps 100% of true duplicate pairs.
2. **Signals.** Each field comparison adds or subtracts points (`[weights]` in `config.toml`):

   | Signal | Adds points | Subtracts points |
   | --- | --- | --- |
   | Student ID | same ID (+8) | different IDs at the same school or county (-8), our stand-in for "same district" |
   | Last name | exact (+3), one-letter typo (+2.5), sounds alike / Jaro-Winkler ≥ 0.88 / hyphenated part (+1.5) | clearly different (-3) |
   | First name | exact (+3), typo (+2.5), nickname from `nicknames.csv` (+2), similar (+1), initial only (+1) | clearly different (-4), so twins stay out of the top band |
   | First/last swapped | +5 | |
   | DOB, both real | exact (+4), day/month swapped (+3), one digit off (+3) | far apart (-5) |
   | DOB, either estimated (10/31) | birth years within 1 (+0.5), weak support only | birth years further apart (-1), never strongly against |
   | School | same (+1.5), feeder pair from `feeders.csv` (+0.5), same county (+0.5) | different county (-1) |
   | Gender | same (+0.5); Unknown on either side is neutral | different (-1), mild because it could be a data error |

3. **Score.** The point total becomes a 1-10 score using `[score].point_floors`. Pairs below `[output].min_score` (default **3**) are left out of `match_candidates.csv`.

Typos count as typos only when everything else lines up. A pair with a one-letter last-name typo plus a one-digit DOB difference, but the same first name, school and gender, still scores 9. A pair with the same name but a missing or estimated DOB stops at 8, so a person reviews it.

**Changing behaviour needs no code change.** Weights, block keys, similarity thresholds, score floors, the output floor, the 9/5 band cutoffs, age bands, the aging-out age and window, and the evaluation cutoffs all live in `config.toml`. `nicknames.csv` and `feeders.csv` sit next to it. `feeders.csv` is empty until Mia lists real middle → high school pairs.

## Evaluation (synthetic data)

Run against the answer key:

```bash
python -m dedup.evaluate samples/synthetic/dedup/participants_clean.csv \
    samples/synthetic/dedup/answer_key.csv --out samples/synthetic/dedup/evaluation/
```

500 records, 344 real people, 168 true duplicate pairs. The planted duplicates include typos, nicknames, initials, swapped names, hyphenated last names, swapped day/month, one-digit DOB errors, estimated DOBs, missing DOBs, missing schools, unknown gender, and people in all three years. The planted look-alikes include twins, common names, siblings, and same-name people at the same school with a missing DOB.

| Cutoff (score >=) | Pairs flagged | True duplicates found | False alarms | Missed | Recall | Precision |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 293 | 168 | 125 | 0 | 100.0% | 57.3% |
| 5 | 188 | 168 | 20 | 0 | 100.0% | 89.4% |
| 7 | 172 | 168 | 4 | 0 | 100.0% | 97.7% |
| 9 | 140 | 140 | 0 | 28 | 83.3% | 100.0% |

Recall = of the true duplicates, how many we caught. Precision = of the pairs we flagged, how many were right.

What sits in each band:

- **9-10 (140 pairs): all correct.** These are exact repeats, typos, nicknames, swapped day/month, one-digit DOB errors, missing schools, and swapped names, each with a real matching DOB.
- **7-8 (32 pairs): 28 true, 4 false.** The true ones are mostly records where one DOB is estimated or missing. The 4 false ones are two different students with the same name and one DOB missing: 3 at the same school, 1 in the same county. Without a DOB the engine can't tell these apart, so a person has to.
- **5-6 (16 pairs): all false.** These are:
  - 8 twin pairs (same last name, DOB and school, different first name)
  - 5 same-name pairs with conflicting DOBs
  - 3 chance pairs where the first name matches and the DOBs are one digit apart, but the last names differ
- **3-4: all false.** Common names, siblings, and same name + same birth year in different counties.

The per-type score breakdown is in [`samples/synthetic/dedup/evaluation/evaluation.md`](../samples/synthetic/dedup/evaluation/evaluation.md).

### Recommended starting cutoffs

| Score | Band | Why |
| --- | --- | --- |
| **9-10** | Almost certain (one-click / bulk merge) | 100% precision on the sample. Every 9-10 pair had a real matching DOB, or a matching student ID. |
| **5-8** | Review queue | On the sample, a cutoff of 7 would already catch every true duplicate. We still recommend **5**, because real rosters will be messier than our fake ones. It costs only about 16 more pairs per 500 records to review, and those are exactly the twin and common-name cases a person should confirm. |
| **1-4** | Hidden | No true duplicates scored below 7 on the sample. Pairs below 3 aren't written at all. |

These are the defaults in `config.toml` (`certain = 9`, `review = 5`, `min_score = 3`). Once Mia has looked at results on real data, re-tune them by editing the config and re-running the evaluation. The evaluation also prints the cutoffs this data supports, using the rules in `[evaluation]`.

## Age report (`age_report.xlsx`)

**How records become people.** The report uses `person_id` when the input has one (for example, after the review app's export). Otherwise it treats pairs scoring in the "almost certain" band (9-10) as the same person, including chains (A=B, B=C).

**Values per person.** Role is the person's most recent role. A real DOB beats an estimated one. When two real DOBs disagree, the most recent record's DOB wins.

**Ages** are calculated as of `[age].as_of`: `"today"` (the default) or a fixed date.

The workbook has these tabs:

- **Age bands**: people by age band × role (Athlete / Unified Partner / Unknown). Real DOBs and estimated DOBs are in separate tables, plus a count of people with no DOB.
- **Athlete vs Unified Partner**: people per role, split by real, estimated or no DOB.
- **Aging out (N yrs)**: people with a real DOB who turn 22 within N years (`aging_out_age = 22`, `aging_out_years = 2`), soonest first.
- **Aging out (estimated DOB)**: the same list for people whose DOB is estimated from grade.
- **Already 22+**: only appears when someone in the data is already 22 or older.

The age report contains names and DOBs. Only run it on real data on SOMA-approved storage, and never commit the output.

## Files

```
dedup/
  cli.py          python -m dedup entry point
  config.toml     all weights, cutoffs and age settings
  nicknames.csv   nickname groups (Mike/Michael ...)
  feeders.csv     optional middle -> high school pairs (empty for now)
  load.py         reads + validates participants_clean.csv
  blocking.py     which pairs get compared
  signals.py      per-field comparisons + reason phrases
  scoring.py      points -> 1-10, writes match_candidates.csv
  people.py       groups records into people
  age_report.py   age analysis + xlsx
  evaluate.py     precision/recall against an answer key
  tests/
samples/synthetic/dedup/   fake input, answer key, evaluation, sample outputs (see its README)
```
