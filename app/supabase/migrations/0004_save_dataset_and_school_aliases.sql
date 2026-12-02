-- SOMA review app: safe concurrent saves, and school aliases added in the app.
-- Run after 0003_decision_fingerprints.sql in the Supabase SQL Editor.

-- --------------------------------------------------------------------------
-- save_dataset(): like replace_dataset(), but refuses to save if anyone else
-- saved since the caller read the data (p_expected_upload_id is the latest
-- uploads.id the caller saw, or null if there were no uploads yet). This stops
-- two people's roster uploads from silently overwriting each other.
-- --------------------------------------------------------------------------
create or replace function public.save_dataset(
  p_participants       jsonb,
  p_candidates         jsonb,
  p_participants_file  text,
  p_candidates_file    text,
  p_expected_upload_id bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_latest bigint;
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- One save at a time; held until this transaction ends.
  perform pg_advisory_xact_lock(hashtext('public.save_dataset'));

  select max(id) into v_latest from public.uploads;
  if v_latest is distinct from p_expected_upload_id then
    raise exception 'data changed since it was read' using errcode = 'P0409';
  end if;

  return public.replace_dataset(p_participants, p_candidates, p_participants_file, p_candidates_file);
end;
$$;

revoke all on function public.save_dataset(jsonb, jsonb, text, text, bigint) from public, anon;
grant execute on function public.save_dataset(jsonb, jsonb, text, text, bigint) to authenticated;

-- replace_dataset() takes the same lock, so the advanced "already cleaned" upload
-- can't interleave with save_dataset().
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
    school_year, source_file, source_row, cleaning_flags, person_id
  )
  select
    record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated,
    dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event,
    school_year, source_file, source_row, cleaning_flags, person_id
  from jsonb_to_recordset(p_participants) as x(
    record_id text, first_name text, last_name text, full_name_raw text, name_key text,
    dob date, dob_is_estimated boolean, dob_raw text, grade text, gender text, role text,
    school_name text, school_raw text, county text, student_id text, event text,
    school_year text, source_file text, source_row integer, cleaning_flags text, person_id text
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
-- School aliases added by reviewers in the app (raw school text -> official
-- school + county). They're used alongside ingest/reference/school_aliases.csv
-- on every upload. Statewide: no district.
-- --------------------------------------------------------------------------
create table public.school_aliases (
  raw_key     text primary key,   -- normalized raw value (same rule as ingest's school_key)
  raw_value   text not null,      -- as first written in a roster
  school_name text not null check (school_name <> ''),
  county      text,
  added_by    text not null default lower(auth.jwt() ->> 'email'),
  added_at    timestamptz not null default now()
);

alter table public.school_aliases enable row level security;
revoke all on public.school_aliases from anon, authenticated;
grant select, delete on public.school_aliases to authenticated;
-- added_by / added_at always come from the database, never the browser.
grant insert (raw_key, raw_value, school_name, county) on public.school_aliases to authenticated;

create policy "reviewers read school aliases" on public.school_aliases
  for select to authenticated using ((select public.is_reviewer()));
create policy "reviewers add school aliases" on public.school_aliases
  for insert to authenticated with check ((select public.is_reviewer()));
create policy "reviewers remove school aliases" on public.school_aliases
  for delete to authenticated using ((select public.is_reviewer()));
