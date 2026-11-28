-- SOMA review app: initial schema.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
--
-- Security model
--   * Only signed-in users whose email is in public.reviewers can read or write anything.
--   * public.decisions is append-only (no update/delete policies): it IS the audit log.
--     An undo is a new row, never an edit.
--   * reviewed_by / reviewed_at are stamped by the database, so they can't be forged
--     from the browser.

-- --------------------------------------------------------------------------
-- Reviewers allowlist (manage from the SQL editor, not from the app)
-- --------------------------------------------------------------------------
create table public.reviewers (
  email        text primary key check (email = lower(email)),
  display_name text,
  added_at     timestamptz not null default now()
);

create or replace function public.is_reviewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.reviewers r
    where r.email = lower(auth.jwt() ->> 'email')
  );
$$;

revoke all on function public.is_reviewer() from public, anon;
grant execute on function public.is_reviewer() to authenticated;

-- --------------------------------------------------------------------------
-- Contract tables (see repo README "Data contract")
-- --------------------------------------------------------------------------
create table public.participants (
  record_id        text primary key,
  first_name       text not null,
  last_name        text not null,
  full_name_raw    text not null,
  name_key         text not null,
  dob              date,
  dob_is_estimated boolean not null,
  dob_raw          text,
  grade            text,
  gender           text not null check (gender in ('Male', 'Female', 'Other', 'Unknown')),
  role             text not null check (role in ('Athlete', 'Unified Partner', 'Unknown')),
  school_name      text,
  school_raw       text,
  county           text,
  student_id       text,
  event            text,
  school_year      text,
  source_file      text not null,
  source_row       integer not null,
  cleaning_flags   text,          -- ';'-separated, exactly as in the contract file
  person_id        text,          -- as uploaded; the export computes the final value
  uploaded_at      timestamptz not null default now()
);

create table public.match_candidates (
  record_a    text not null,
  record_b    text not null,
  score       smallint not null check (score between 1 and 10),
  reasons     text not null,
  uploaded_at timestamptz not null default now(),
  primary key (record_a, record_b),
  check (record_a < record_b)     -- the app stores pairs in sorted order
);

create index match_candidates_score_idx on public.match_candidates (score desc);

create table public.decisions (
  id          bigint generated always as identity primary key,
  record_a    text not null,
  record_b    text not null,
  decision    text not null check (decision in ('same', 'different', 'undo')),
  reviewed_by text not null,
  reviewed_at timestamptz not null,
  check (record_a < record_b)
);

create index decisions_pair_idx on public.decisions (record_a, record_b, id);

create or replace function public.stamp_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.reviewed_by := lower(auth.jwt() ->> 'email');
  new.reviewed_at := now();
  return new;
end;
$$;

create trigger decisions_stamp
before insert on public.decisions
for each row execute function public.stamp_decision();

-- --------------------------------------------------------------------------
-- Row level security
-- --------------------------------------------------------------------------
alter table public.reviewers        enable row level security;
alter table public.participants     enable row level security;
alter table public.match_candidates enable row level security;
alter table public.decisions        enable row level security;

revoke all on public.reviewers, public.participants, public.match_candidates, public.decisions from anon;
revoke all on public.reviewers, public.participants, public.match_candidates, public.decisions from authenticated;

grant select                 on public.reviewers        to authenticated;
grant select, insert, delete on public.participants     to authenticated;
grant select, insert, delete on public.match_candidates to authenticated;
grant select, insert         on public.decisions        to authenticated;

create policy "reviewers read reviewers" on public.reviewers
  for select to authenticated using ((select public.is_reviewer()));

create policy "reviewers read participants" on public.participants
  for select to authenticated using ((select public.is_reviewer()));
create policy "reviewers upload participants" on public.participants
  for insert to authenticated with check ((select public.is_reviewer()));
create policy "reviewers replace participants" on public.participants
  for delete to authenticated using ((select public.is_reviewer()));

create policy "reviewers read candidates" on public.match_candidates
  for select to authenticated using ((select public.is_reviewer()));
create policy "reviewers upload candidates" on public.match_candidates
  for insert to authenticated with check ((select public.is_reviewer()));
create policy "reviewers replace candidates" on public.match_candidates
  for delete to authenticated using ((select public.is_reviewer()));

-- Append-only audit log: read + insert, no update/delete.
create policy "reviewers read decisions" on public.decisions
  for select to authenticated using ((select public.is_reviewer()));
create policy "reviewers log decisions" on public.decisions
  for insert to authenticated with check ((select public.is_reviewer()));
