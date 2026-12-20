-- SOMA review app: upload fields, record edits/deletions, merge value choices.
-- Run after 0005_access_requests.sql in the Supabase SQL Editor, BEFORE deploying the app
-- version that needs it (that version reads the new columns on every page).
--
-- 1. participants gets event_name, sport_name, school_district (typed on the Upload page and
--    stored on every record of that upload; exported after person_id) and role_raw (the role
--    exactly as the roster wrote it, e.g. "Teacher"; shown on the Records page, not exported).
-- 2. replace_dataset() stores those, and keeps each record's uploaded_at across later saves
--    (it used to reset every record to the time of the latest save). "Prefer the most recent
--    upload" on the Merge conflicts page uses it.
-- 3. record_edits / removed_records: edits and deletions made on the Records page, so they
--    still apply when the same roster file is uploaded again.
-- 4. merge_settings / merge_choices: which value to keep when records of one person disagree.

-- --------------------------------------------------------------------------
-- 1. New participant columns
-- --------------------------------------------------------------------------
alter table public.participants
  add column if not exists event_name      text,
  add column if not exists sport_name      text,
  add column if not exists school_district text,
  add column if not exists role_raw        text;

-- --------------------------------------------------------------------------
-- 2. replace_dataset(): same signature and lock as in 0004, plus the new columns.
-- --------------------------------------------------------------------------
create or replace function public.replace_dataset(
  p_participants      jsonb,
  p_candidates        jsonb,
  p_participants_file text,
  p_candidates_file   text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_upload_id bigint;
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.save_dataset'));

  delete from public.match_candidates where true;
  delete from public.participants where true;

  insert into public.participants (
    record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated,
    dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event,
    school_year, source_file, source_row, cleaning_flags, person_id,
    event_name, sport_name, school_district, role_raw, uploaded_at
  )
  select
    record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated,
    dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event,
    school_year, source_file, source_row, cleaning_flags, person_id,
    event_name, sport_name, school_district, role_raw, coalesce(uploaded_at, now())
  from jsonb_to_recordset(p_participants) as x(
    record_id text, first_name text, last_name text, full_name_raw text, name_key text,
    dob date, dob_is_estimated boolean, dob_raw text, grade text, gender text, role text,
    school_name text, school_raw text, county text, student_id text, event text,
    school_year text, source_file text, source_row integer, cleaning_flags text, person_id text,
    event_name text, sport_name text, school_district text, role_raw text, uploaded_at timestamptz
  );

  insert into public.match_candidates (record_a, record_b, score, reasons)
  select record_a, record_b, score, reasons
  from jsonb_to_recordset(p_candidates) as x(
    record_a text, record_b text, score smallint, reasons text
  );

  insert into public.uploads (
    uploaded_by, participants_file, candidates_file, participant_count, candidate_count
  )
  values (
    lower(auth.jwt() ->> 'email'), p_participants_file, p_candidates_file,
    jsonb_array_length(p_participants), jsonb_array_length(p_candidates)
  )
  returning id into v_upload_id;

  return v_upload_id;
end;
$$;

-- --------------------------------------------------------------------------
-- Who/when on the tables below always comes from the database, never the browser.
-- --------------------------------------------------------------------------
create or replace function public.stamp_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.changed_by := lower(auth.jwt() ->> 'email');
  new.changed_at := now();
  return new;
end;
$$;

-- --------------------------------------------------------------------------
-- 3. Record edits and deletions (Records page)
-- --------------------------------------------------------------------------
create table if not exists public.record_edits (
  record_id   text primary key,
  fingerprint text not null,          -- name_key|dob of the record as ingest cleaned it
  changes     jsonb not null,         -- { "role": "Athlete", ... }
  changed_by  text not null,
  changed_at  timestamptz not null
);

create table if not exists public.removed_records (
  record_id   text primary key,
  fingerprint text not null,
  row_data    jsonb not null,         -- the whole record, so it can be restored
  changed_by  text not null,
  changed_at  timestamptz not null
);

-- --------------------------------------------------------------------------
-- 4. Merge conflicts: the default rule, and per-field picks
-- --------------------------------------------------------------------------
create table if not exists public.merge_settings (
  id             smallint primary key default 1 check (id = 1),  -- a single row
  rule           text not null default 'keep_each'
                 check (rule in ('keep_each', 'most_recent_upload', 'most_recent_school_year', 'prefer_file')),
  preferred_file text,
  changed_by     text not null,
  changed_at     timestamptz not null
);

create table if not exists public.merge_choices (
  group_key  text not null,           -- the person's record_ids, sorted, comma-separated
  field      text not null,           -- name / dob / gender / role / student_id
  record_id  text not null,           -- keep this record's value
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (group_key, field)
);

do $$
declare t text;
begin
  foreach t in array array['record_edits', 'removed_records', 'merge_settings', 'merge_choices'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_stamp', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.stamp_changed()', t || '_stamp', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', 'reviewers read ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'reviewers write ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_reviewer()))', 'reviewers read ' || t, t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_reviewer())) with check ((select public.is_reviewer()))', 'reviewers write ' || t, t);
  end loop;
end;
$$;
