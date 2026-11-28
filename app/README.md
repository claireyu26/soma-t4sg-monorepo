# Review app (SWE 3)

A web app where SOMA staff (Kevin, Mia and approved team members) sign in, review likely duplicate
student records, and download a clean export with one `person_id` per real student.

Stack: **Next.js 16** (App Router, TypeScript, Tailwind) + **Supabase** (Postgres + login).

> Use **synthetic data only** (`samples/synthetic/app/`) until SOMA approves where real data may be
> stored. The Supabase free tier is not approved for real student records.

## Status

| Part | Status |
| --- | --- |
| Invite-only login, sign-out, route protection | Done |
| Database schema with row level security and an append-only audit log | Done (`supabase/migrations/0001_init.sql`) |
| Overview page (row counts) | Done |
| Upload + contract validation | To do |
| Review queue (sort, filters, Same / Different / Skip, bulk confirm 9-10) | To do |
| Decision log + undo + `decisions.csv` download | To do |
| Export with `person_id` (chains grouped) | To do |

## One-time setup

### 1. Supabase project

In the Supabase dashboard for the **Review App** project:

1. **Create the tables:** go to SQL Editor, choose New query, paste all of
   [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) and click Run.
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

Other scripts: `npm run build`, `npm run lint`.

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
│   ├── contract.ts        contract columns, allowed values, types
│   └── supabase/          server client, proxy client, env loading
└── src/app/
    ├── login/             sign-in page
    ├── not-approved/      signed in but not on the reviewers list
    ├── actions/auth.ts    signIn / signOut Server Actions
    └── (review)/          everything behind login: overview, upload, queue, log, export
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
