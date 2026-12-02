-- SOMA review app: uploads.
-- Run after 0001_init.sql in the Supabase SQL Editor.
--
-- After this migration the ONLY way to change participants / match_candidates is
-- public.replace_dataset(), which swaps both tables in one transaction (all or
-- nothing) and records who uploaded what in public.uploads.
-- Decisions are never touched by an upload.

create table public.uploads (
  id                bigint generated always as identity primary key,
  uploaded_by       text not null,
  uploaded_at       timestamptz not null default now(),
  participants_file text not null,
  candidates_file   text not null,
  participant_count integer not null,
  candidate_count   integer not null
);

alter table public.uploads enable row level security;
revoke all on public.uploads from anon, authenticated;
grant select on public.uploads to authenticated;
create policy "reviewers read uploads" on public.uploads
  for select to authenticated using ((select public.is_reviewer()));

-- Direct writes are no longer allowed; uploads go through replace_dataset().
drop policy "reviewers upload participants"  on public.participants;
drop policy "reviewers replace participants" on public.participants;
drop policy "reviewers upload candidates"    on public.match_candidates;
drop policy "reviewers replace candidates"   on public.match_candidates;
revoke insert, delete on public.participants, public.match_candidates from authenticated;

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

revoke all on function public.replace_dataset(jsonb, jsonb, text, text) from public, anon;
grant execute on function public.replace_dataset(jsonb, jsonb, text, text) to authenticated;
