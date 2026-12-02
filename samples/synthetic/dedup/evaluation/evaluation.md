# Dedup evaluation (synthetic data)

Records: 500, true duplicate pairs: 168, pairs compared after blocking: 10575 (blocking keeps 100% of true pairs).

| Cutoff (score >=) | Pairs flagged | True duplicates found | False alarms | Missed | Recall | Precision |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 293 | 168 | 125 | 0 | 100.0% | 57.3% |
| 5 | 188 | 168 | 20 | 0 | 100.0% | 89.4% |
| 7 | 172 | 168 | 4 | 0 | 100.0% | 97.7% |
| 9 | 140 | 140 | 0 | 28 | 83.3% | 100.0% |

Recall = of the true duplicates, how many we caught. Precision = of the pairs we flagged, how many were right.

**Cutoffs this data supports:** 9-10 = almost certain (one-click merge), 7-8 = review queue, below 7 = hidden. (Rules: 'certain' starts at the lowest score where every level up to 10 is at least 98% correct; 'review' is the highest score that still catches 99% of true duplicates.)

Scores given to planted duplicates, by type (score:count, 0 = never compared):

| Duplicate type | Pairs | Scores |
| --- | --- | --- |
| dob_estimated | 10 | 8:10 |
| dob_missing | 6 | 10:1, 8:3, 7:2 |
| dob_one_digit | 8 | 10:6, 9:2 |
| dob_swapped | 8 | 10:5, 9:3 |
| exact_repeat | 40 | 10:35, 9:3, 8:2 |
| gender_unknown | 4 | 10:3, 9:1 |
| hyphenated_last | 4 | 10:1, 9:3 |
| initial_only | 4 | 9:4 |
| names_swapped | 4 | 10:2, 9:2 |
| nickname | 10 | 10:7, 9:3 |
| nickname_and_dob_estimated | 4 | 8:4 |
| school_missing | 8 | 9:8 |
| three_years | 36 | 10:28, 9:1, 8:7 |
| typo_and_dob_digit | 4 | 9:4 |
| typo_first | 8 | 10:6, 9:2 |
| typo_last | 10 | 10:8, 9:2 |

Scores given to planted look-alikes (different people), by type:

| Look-alike type | Pairs | Scores |
| --- | --- | --- |
| common_name | 49 | 6:1, 5:1, 3:14, 2:2, 1:31 |
| same_name_same_school | 4 | 8:3, 7:1 |
| same_name_same_year | 4 | 3:4 |
| sibling | 15 | 3:2, 2:1, 1:12 |
| twin | 8 | 6:6, 5:2 |
