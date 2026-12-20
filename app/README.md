# Special Olympics MA School Data Reviewer

This is the last step of the SOMA Schools Data pipeline. The cleaning step (`ingest/`) and the dedup
step (`dedup/`) produce two CSVs. Kevin and Mia upload them here, go through the possible duplicate
students pair by pair, and download a spreadsheet for Tableau where each real student has one
`person_id`.

```
participants_clean.csv ─┐
                        ├─► Upload ─► Review ─► Export ─► final_export.xlsx ─► Tableau
match_candidates.csv ───┘
```

We built it with Next.js 16 and Supabase (Postgres plus sign-in).

> Only use the synthetic data in `samples/synthetic/app/` for now. SOMA hasn't approved anywhere to
> store real student records yet, and the Supabase free tier isn't approved for that.

## What it does

The main pages, used roughly in this order (plus Schools and People).

### Overview

Shows which step you're on (upload, review or export), links to the next one, and counts records and
pairs.

### Upload

Pick `participants_clean.csv` and `match_candidates.csv`. The app checks both against the shared
contract before saving anything and lists any problems by file, row and column. Columns that aren't
in the contract are ignored. Re-uploading replaces the records and pairs but keeps past decisions.

### Records

Browse, search and filter every record (by name, role, school, file), fix a record's details, or delete records that
shouldn't be exported, such as a teacher listed on a roster. See [Records page](#records-page).

### Review queue

One pair at a time, highest score first, with the two records side by side and differences
highlighted.

- Mark each pair as the same person (S), different people (D), or skip it for now (N). U undoes your
  last decision.
- Filter by score range or school. Pairs scored 1–4 are hidden by default.
- Pairs scored 9–10 can be confirmed all at once.
- A pair marked as different people doesn't come back unless that decision is undone.

### Decision log

Every decision, with who made it and when. Undoing adds a new row rather than changing an old one.
You can filter the log, undo any decision that's still in effect, and download it as
`decisions.csv`.

### Merge conflicts

Lists every name, date of birth, gender, role and student ID that disagrees between records marked as the same person,
and lets you choose which value they all get, by hand or with a default rule. See
[Merge conflicts](#merge-conflicts-which-value-to-keep).

### Export

Gives every student one `person_id`. Records marked as the same person share an ID, including through
chains (if A matches B and B matches C, all three match). Download as `.xlsx` or `.csv`. Before you
download, the page lists the merged groups and warns about any pair marked as different people that
a chain put together anyway.

### Security and tests

Only approved reviewers can sign in, and the database itself rejects requests from anyone else.
Uploaded CSVs aren't stored, only their rows. See
[How access control works](#how-access-control-works).

`npm test` runs the tests against the synthetic samples, including every broken file in
`samples/synthetic/app/invalid/` and the expected `person_id` groups.

## One-time setup

### 1. Supabase project

In the Supabase dashboard for the **Review App** project:

1. **Create the tables:** go to SQL Editor, choose New query, paste all of each file in
   [`supabase/migrations/`](supabase/migrations/) and click Run. Run them in number order
   (`0001_…`, then `0002_…`), each one once. When updating an existing project, run any new migration **before**
   deploying the app version that needs it (for example `0006_upload_fields_records_merge.sql` adds columns every
   page reads; until it's run, pages fail and uploads say "The database needs updating").
2. **Turn off public sign-up:** go to Authentication → Sign In / Providers and switch off
   **Allow new users to sign up**. (Even if this is left on, people outside the reviewers list
   can't see any data, but keep it off.)
3. **Create each user:** go to Authentication → Users → Add user → Create new user, enter an
   email and password, and tick **Auto Confirm User**.
4. **Approve each user:** in the SQL Editor, run:
   ```sql
   insert into public.reviewers (email, display_name) values
     ('someone@example.org', 'Someone');
   ```
   Emails must be lowercase. To remove access, `delete from public.reviewers where email = '...';`.

### 2. Environment variables

```bash
cp .env.example .env.local
```

Fill in `.env.local` from the Supabase dashboard:
- `NEXT_PUBLIC_SUPABASE_URL`: Project Settings → Data API → Project URL
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings → API Keys → publishable key (`sb_publishable_…`)

Never put the **secret** / `service_role` key in this app. `.env.local` is git-ignored.

### 3. Install and run

Requires Node.js 20+.

```bash
cd app
npm install
npm run dev        # http://localhost:3000
```

Other scripts: `npm test` (validation tests against `samples/synthetic/app/`), `npm run build`,
`npm run lint`.

### Running all the tests (one command)

```bash
cd app
npm run test:all
```

This runs, stopping at the first failure: the Python tests (`ingest/tests`, `dedup/tests`, using
`../.venv`), the unit tests (vitest), the typecheck, lint, and then the browser tests.

The browser tests (`npm run test:e2e`, in `e2e/`) drive the **production build** in a real
Chromium against a **local Supabase in Docker**, never the project in `.env.local`:

- Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/) running. The first run
  downloads the Supabase images (a few minutes).
- The script starts the local Supabase (`npx supabase@3.7.0 start`), wipes it and applies every migration
  in `supabase/migrations/` (`npx supabase@3.7.0 db reset`), builds into `.next-e2e/` with the local keys,
  and serves it on port 3100. It refuses to run if any URL isn't `localhost`/`127.0.0.1`.
- They cover: upload with Event/Sport/District filled in and blank (through re-upload, edit, merge
  and export); bad files (empty, headers only, missing/extra columns, blank rows, BOM, Latin-1, renamed
  .xls, damaged or password-protected .xlsx, over 50 MB, 3,000 rows, one bad file among good ones); a
  stale page after a redeploy; the Records page; merge conflicts and every rule; the export columns
  Tableau relies on; school alias edits; and every page with no browser console or server log errors.
- Options: `npm run test:e2e -- --no-build` reuses the last build; anything else is passed to
  Playwright, e.g. `npm run test:e2e -- e2e/records.spec.ts` or `-- --headed`. Failures leave a
  report in `playwright-report/` and the server log in `e2e/.output/server.log`.
- `npx supabase@3.7.0 stop` shuts the local database down when you're done.

On Windows, if a bare `npm test` fails every file with "Cannot read properties of undefined
(reading 'config')", the terminal's folder has a lower-case drive letter (`c:\...`, as VS Code's
Git Bash does): `cd` to `C:\...` and run it again. `npm run test:all` takes care of this itself.

## Uploading data

### Raw rosters (the normal way)

Drag in any number of roster files exactly as schools sent them (.xlsx, .csv, .tsv, .docx), or pick a
whole folder. **Clean and preview** runs the repo's own cleaning (`ingest/`) and duplicate scoring
(`dedup/`) on the server and shows what it found, without saving. **Save to the app** / **Add to the app**
then stores the result.
- Nothing has to be fixed first: problems are flagged on the rows, not rejected. Files that can't be read
  (old .xls/.doc, PDFs) are listed and the rest still go in.
- New files are **added** to what's already in the app. Uploading a file with the same name again
  replaces that file's earlier rows. Duplicates are always re-scored across all records.
- Past decisions are kept, as before.
- **School year:** optional box on the form, used only for rows and files that don't say their own
  (passed to ingest as `--school-year`). A school year written in the file or on a row wins over the box.
- **Event name, Sport name, School district:** optional boxes, stored on **every** new record from that upload (the files
  never say these, so nothing overrides them), kept through later uploads, merges and edits, and exported as
  `event_name`, `sport_name` and `school_district` after `person_id`. Upload files from different events or districts
  separately. The district is also passed to ingest as `--district`, so district-only abbreviations in the school list
  (`BHS` in Brockton) are read for files whose format config doesn't name a district. They're separate from the existing
  `event` column, which ingest fills from a roster's own Sport/Event/Program column or the format config. Records already
  in the app keep the values they were uploaded with; change one record's on the Records page.
- **Edits and deletions from the Records page are kept** when a file is uploaded again: the preview says how many.
- **New versions of a file:** if a new file's name looks like an older one in the app ("Roster v2.xlsx",
  "Roster (1).xlsx", "Roster - updated.xlsx"), the preview asks whether it replaces the older one. Years
  and other numbers aren't ignored, so "Games 2025" and "Games 2026" are never paired.
- **Files in the app:** the Upload page lists every file the current records came from, with a **Remove**
  button that takes its records out and re-scores duplicates.
- **Rows left out** by the cleaning (no name, repeated header, ...) are listed in the preview.
- **Two people at once:** a save is refused if anyone else saved since your preview (or since the page
  loaded, for Remove and school matches), so nobody's upload is silently overwritten. This is enforced
  by `save_dataset()` in the database (migration 0004).
- The server needs Python with the pipeline's requirements: run the root README's setup so `.venv/`
  exists next to `app/`, or set `PIPELINE_PYTHON` / `PIPELINE_ROOT` in `.env.local`. Hosting therefore
  needs a server with both Node and Python (Vercel's serverless functions won't run it as is). The
  repo-root `Dockerfile` packages both, and `render.yaml` deploys it on Render (see "Deploying" below).
- Uploaded files only touch a temporary folder that is deleted straight after.

### Schools page

Lists school values the cleaning couldn't match ("BHS", "Downey"), with how many records use each. Pick
or type the official school and click **Match**: the app fills in school and county on those records,
re-scores duplicates, and saves the match in `public.school_aliases` so every later upload uses it too
(on top of `ingest/reference/school_aliases.csv`). App matches are statewide (no district). Copy them into
the repo's CSV now and then so the Python pipeline run by hand uses them as well.

When a file has no school column and the school comes from the file itself (a "School Name:" box or the
format config), ingest leaves `school_raw` blank. The app fills it with that file-level value so those
records can be matched here too.

### Already-cleaned CSVs (advanced)

Under **Advanced** on the Upload page you can still upload a `participants_clean.csv` and
`match_candidates.csv` you made yourself. This replaces everything. Pick both files, then click **Check files**.
- The browser checks both files against the contract and lists every problem by row and column. Try
  the files in `samples/synthetic/app/invalid/` to see the messages.
- Columns that aren't in the contract (such as `shirt_size`) are ignored and listed. `person_id` may be
  missing from the participants file.
- **Replace current data** sends the files to the server, which checks them again, then swaps both tables
  in one transaction (`replace_dataset()`): either all of it saves or none of it does.
- Each upload is recorded in the `uploads` table. Decisions are never removed by an upload.
- The CSV files themselves are never stored, only the checked rows.

## Records page

`/records` lists every record, 50 per page, sorted by name.
- **Search** matches first/last name, the name as written, student ID, record ID, school as written and the role as
  written. Filters: role, school (or blank school), source file. Filters live in the URL, so a filtered view can be
  bookmarked.
- **Quick filter "Not athlete or partner"** shows records whose role is `Unknown` or was ambiguous: the roster said
  something else ("Teacher", "Coach", "Aide"), left it blank, or said just "Unified". The role column shows what the
  roster actually said (`role_raw`, read from ingest's `participants_raw_values.csv`). The contract only allows
  Athlete / Unified Partner / Unknown, so a teacher is stored as `Unknown` and flagged `role_unrecognized`.
- **Edit** a record's name, date of birth, grade, gender, role, school, county, student ID, event, school year, event
  name, sport name and district. Flags that described the old value are removed (e.g. `role_unrecognized` once the role
  is set). Changing a field dedup scores on (name, DOB, gender, student ID, school, county) re-checks possible
  duplicates. `name_key` is never changed, so fixing a name typo doesn't undo review decisions; changing a **date of
  birth** does make that record's past decisions need reviewing again (see "When record IDs get reused").
- **Delete** selected records (tick them, or tick the header box for the whole page). Deleted records leave the export
  and the review queue, and are listed under **Deleted records** with who deleted them and when, with a **Restore**
  button. A copy of each is kept in `removed_records`.
- Edits and deletions are remembered (`record_edits`, `removed_records`) by record ID **and** the student's fingerprint
  (`name_key` + DOB as ingest cleaned it). When the same roster file is uploaded again, edits are re-applied and deleted
  records stay out; if that row now holds a different student, the old edit or deletion is ignored.
- Every change goes through `save_dataset()`, so it's refused if anyone else saved since the page loaded.

## Merge conflicts: which value to keep

### How merging worked until now

A "merge" in this app never chooses between values. Marking a pair **Same person** only makes the two records share a
`person_id` in the export (chains included). The export keeps **one row per record**, one per roster appearance, each
with exactly the values its own roster gave. So if one roster says "Athlete" and another "Unified Partner", the export has
two rows with the same `person_id`, one of each, and Tableau sees both. Nothing picked one.

(Separately, dedup's `age_report.xlsx` builds one summary line per person for the age analysis, `dedup/people.py`:
name, role and school from the record with the latest school year, file order breaking ties; date of birth from the
latest record with a real one, else an estimated one. That's only used in the age report, never in the export.)

### What you can control now

The **Merge conflicts** page (`/merge`) lists, for every person with 2+ records, each field where their records
disagree. Only fields that describe the person count: **name, date of birth, gender, role, student ID**. School, grade,
school year and events describe one participation and legitimately differ between a student's rosters, so they're
never "conflicts". Blank and `Unknown` values never count as a disagreement and are never chosen over a real value.

For each conflict you can pick which record's value to keep, or leave it to the **default rule**:

| Rule | Picks |
| --- | --- |
| Keep each record's own value (default) | Nothing: each row keeps its roster's value. Exactly the old behavior, so the export doesn't change until someone chooses. |
| Prefer the most recently uploaded file | The value from the record whose roster was uploaded last (ties: latest school year, then smallest record ID). |
| Prefer the most recent school year | The value from the record with the latest school year (ties: most recently uploaded). |
| Prefer a chosen source file | The value from that file's record when the person has one; otherwise the most recently uploaded. |

For dates of birth, a real date always beats one estimated from grade, whatever the rule. A value picked by hand always
beats the rule.

When a value is chosen, **every row of that person gets it in the export** (date of birth moves together with
`dob_is_estimated`; name means first + last name). The export's columns and rows stay the same: only values change.
The stored records aren't touched, so switching back to "keep each" restores the old export.

- Picks are saved per person **and** their exact set of records (`merge_choices.group_key`). If the person gains or
  loses a record (a new "same" decision, an undo, a deleted record), their picks no longer apply and they show up again.
- The rule is one setting for everyone (`merge_settings`). Who changed it, and when, is recorded.
- The Export page shows how many fields disagree, the current rule, and how many still keep each record's own value,
  with a link here. The review queue mentions it when the two records shown disagree on one of these fields.
- "Prefer the most recently uploaded file" uses each record's `uploaded_at`, which (from migration 0006) is kept when
  later uploads re-save the data. Records saved before 0006 all carry the time of the last save before it.

## Reviewing pairs

The Review queue shows one pending pair at a time, highest score first, with both records side by side.
Rows that differ are highlighted.
- **Same person (S)** / **Different people (D)** each add a row to the decision log. **Skip (N)** moves
  the pair to the back of the line for this visit and isn't logged. **Undo (U)** reverses your last decision.
- Filters: a score range (default 5-10; 1-4 is hidden by default) and a school (a pair matches if
  either record is at that school).
- **Confirm all as same person** marks every pending 9-10 pair in the current school filter. Each pair is
  logged separately and can be undone.
- A pair with an active decision never appears in the queue, so pairs marked "different" stay gone.
  Undo works like a stack: `different → undo → same` ends as "same", and `same → undo` puts the pair back.
- If two reviewers decide the same pair at once, the second one gets a "reload" message instead of a
  duplicate decision.

## Decision log

The Decision log lists every row of the audit log, newest first, with the reviewer, the time (Eastern),
the pair and its current status:
- **Current:** this decision is in effect, and has an **Undo** button.
- **Replaced by a later decision:** a newer decision on the same pair is in effect. It becomes current
  again if that newer one is undone.
- **Undone:** a later undo reversed it. Undo rows say which decision they reversed.

Filters (combine freely): current decisions only, reviewer, decision type (same / different / undo),
score range, and name or record ID search. The log shows 50 rows per page with numbered pages
(page 1 = newest); change `PAGE_SIZE` in `src/app/(review)/log/page.tsx` to adjust. Scores come from the current upload, so a score filter
hides decisions about pairs that are no longer in the data; "All scores" shows them. **Download decisions.csv**
(`/log/decisions.csv`) gives the full log in the contract format (`record_a, record_b, decision,
reviewed_by, reviewed_at`, times in ISO 8601 UTC). Values that Excel would run as formulas are escaped.

Undo from the log is refused if anyone changed that pair after the page loaded, so you never undo a
decision you didn't see.

## Export for Tableau

The Export page downloads `final_export.xlsx` (or `.csv`): every participant row plus `person_id`.
- Records linked by current "Same person" decisions share one `person_id`, including through chains
  (A=B and B=C puts A, B and C together even if A-C was never a pair). Every other record gets its own.
- `person_id` comes from the group's smallest `record_id` (`rec_000123` → `per_000123`), so a student
  keeps the same ID across exports unless their group gains a record with a smaller ID.
- Any `person_id` already in the uploaded file is replaced by the app's grouping.
- Values chosen on the **Merge conflicts** page are applied (by default nothing changes; see above).
- The page shows how many pairs are still pending, a preview of linked records, merge conflicts, and **decision conflicts**:
  pairs marked "different" that a chain of "same" decisions joined anyway. Fix those by undoing a
  decision in the log.
- The xlsx has a "Participants" sheet (dates are real Excel dates, `dob_is_estimated` is TRUE/FALSE,
  student IDs keep leading zeros) and an "Export info" sheet (who exported, when, counts).
- **Column order:** the contract columns (ending in `person_id`), then `event_name`, `sport_name`, `school_district`.
  The new ones are at the end so every column Tableau already uses keeps its position. Change `EXPORT_COLUMNS` in
  `src/lib/export.ts` once Mia confirms the master workbook layout. Records deleted on the Records page aren't exported.

## When record IDs get reused

Decisions are tied to record IDs. If a later upload gives an old ID to a different student, the old
decision must not carry over to them. So every decision also stores a fingerprint of both records
(`name_key` + date of birth), filled in by the database when the decision is saved, along with the
pair's score at that moment.

A decision only counts while both fingerprints still match the records in the current data. If they
don't:
- the Upload page warns before saving ("N pairs with past decisions now belong to different students"),
- the queue shows those pairs as pending again, and the export doesn't use those decisions to link
  records,
- the decision log keeps them, marked "Made on different data, not applied", without names (today's
  names would be the wrong people).

This also means that if the cleaning step corrects a student's name or date of birth, decisions about
that record need reviewing again. Decisions made before fingerprints existed (and decisions about
records that aren't in the current data) can't be checked, so they're applied as before.

`decisions.csv` has the contract's five columns plus `score` at the end (the score when the decision
was made).

**Record IDs must stay the same across re-runs of the pipeline.** Decisions are tied to `record_id`.
If a new upload doesn't contain records that past decisions refer to, the page warns before you upload.

## When something goes wrong: errors and logs

- Every form that calls the server (upload, save, remove file, records, merge) catches failures and shows a specific
  message in the page, with a reference code like `ERR-7F3A2C`. Nothing replaces the whole page any more.
- Messages cover the common causes: the app was redeployed since the page was opened (reload), a file changed or moved
  after it was chosen or is an online-only OneDrive file (choose it again), the connection dropped, a file too large,
  the cleaning step timing out (5 minutes) or running out of memory (try fewer files), and one unreadable file in a
  batch (the others still import; it's listed under "Files that couldn't be read").
- Files are read in the browser before sending, so an unreadable file is named instead of failing the whole request.
- If a page does crash, `src/app/(review)/error.tsx` shows what happened with a reference code and a Try again button,
  keeping the navigation (`src/app/global-error.tsx` covers the rest).
- **Logs** (Render: the service's **Logs** tab; locally: the terminal running `npm run dev`). Each line is JSON; search
  for the reference code:
  - `"where":"upload.rosters"`: every upload/preview with duration, file types and sizes, row counts or the error.
  - `"where":"pipeline.python"`: a failed Python step with its exit code, signal (SIGKILL = out of memory) and the end
    of stderr (Python's traceback).
  - `"source":"browser"`: errors that happened in someone's browser (sent to `/api/client-error`), with the page, the
    browser (user agent) and the stack trace.
  - `"source":"server"`: any error Next.js caught (`src/instrumentation.ts`), with the page and the digest shown on the
    error screen.
  - Logs never contain student names or dates of birth; files are logged by type and size only.

## How access control works

There are three layers, so a mistake in one doesn't expose data:

1. **`src/proxy.ts`** refreshes the session cookie and redirects signed-out visitors to `/login`.
2. **`requireReviewer()`** (`src/lib/auth.ts`) runs at the top of every page and Server Action. It
   checks the user is signed in *and* on the `reviewers` list (otherwise `/not-approved`).
3. **Row level security in Postgres:** every table is readable only by users on the `reviewers`
   list, even if someone calls the Supabase API directly with the public key.

The `decisions` table is the audit log. It allows only `select` and `insert`, never update or delete,
so an undo is a new `undo` row. `reviewed_by` and `reviewed_at` are set by the database from the
signed-in user, so they can't be faked from the browser.

## Code map

```
app/
├── supabase/migrations/   SQL to run in the Supabase SQL editor
├── src/proxy.ts           session refresh + signed-out redirect (Next 16 renamed middleware → proxy)
├── src/lib/
│   ├── auth.ts            requireReviewer(): the per-request access check
│   ├── contract.ts        contract columns, allowed values, types, upload fields
│   ├── records.ts         Records page: filters, edits, re-applying edits/deletions
│   ├── merge.ts           merge conflicts: rules and picks
│   ├── log.ts             server error logging (reference codes)
│   ├── client-errors.ts   runAction(): Server Action calls that never crash the page
│   └── supabase/          server client, proxy client, env loading
└── src/app/
    ├── login/             sign-in page
    ├── not-approved/      signed in but not on the reviewers list
    ├── actions/auth.ts    signIn / signOut Server Actions
    ├── api/client-error/  receives browser errors for the server logs
    └── (review)/          everything behind login: overview, upload, records, schools, queue, log, merge, export
```

## Notes for developers

- `cacheComponents` is **off** in `next.config.ts` on purpose. Every page is per-user and shows PII,
  so nothing should be prerendered or cached on the server.
- This Next.js version differs from most tutorials. Check `node_modules/next/dist/docs/` (see `AGENTS.md`).
- Data access goes through the Supabase client acting as the signed-in user, so row level security
  always applies. Keep database calls inside `src/lib/` so hosting can be swapped later if SOMA
  requires its own Postgres.
- Pairs are unordered: always store them with `record_a < record_b` (`pairKey()` in `contract.ts`).
  The database enforces this.

## Deploying (Render)

The app runs Python on its server, so it's deployed as one Docker container (repo-root `Dockerfile`)
rather than on Vercel.

1. In Render: **New → Blueprint**, connect the GitHub repo, and pick the branch to deploy. Render reads
   `render.yaml`.
2. Enter `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` when asked (same values as
   `.env.local`). They're built into the browser code, so changing them needs a redeploy.
3. Render builds and deploys on every push to that branch.

The free plan sleeps after about 15 minutes without visits; the first visit after that takes up to a
minute. To test the image locally: `docker build -t soma-review --build-arg NEXT_PUBLIC_SUPABASE_URL=...
--build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... .` then `docker run -p 3000:3000 -e
NEXT_PUBLIC_SUPABASE_URL=... -e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... soma-review`.

## Accounts: sign up on the website, reviewers approve

Anyone can click **Create an account** on the sign-in page. They land on a "Waiting for approval" screen
and see no data until any current reviewer approves them on the **People** page. That page also lists
reviewers (with who approved them) and can remove anyone except yourself, or decline a request (deletes the
account). The database still enforces access (RLS requires `is_reviewer()`), so the website can't be
bypassed. Uses migration 0005.

Supabase settings (Authentication → Sign In / Providers): "Allow new users to sign up" **on**, "Confirm
email" **off**. With email confirmation off there's no email to set up; the trade-off is that someone could
sign up using another person's email, so reviewers should only approve people they're expecting. (For a
bigger team, turn "Confirm email" on and set up custom SMTP: the app handles the email link at
`/auth/confirm`, and Redirect URLs in Supabase need the app's address.)

The first reviewer still has to be added by hand (see "One-time setup").
