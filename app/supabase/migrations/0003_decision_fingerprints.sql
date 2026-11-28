-- SOMA review app: decision fingerprints.
-- Run after 0002_uploads.sql in the Supabase SQL Editor.
--
-- Decisions are tied to record IDs. If a later upload reuses an ID for a different
-- student, an old decision would silently apply to the wrong people. To prevent that,
-- every decision now stores a fingerprint of both records as they were when it was
-- made (name_key + dob). The app only applies a decision while those fingerprints
-- still match the current records; otherwise it is kept in the log but ignored.

alter table public.decisions
  add column fingerprint_a text,
  add column fingerprint_b text,
  -- The pair's score when the decision was made (dedup may rescore pairs later).
  add column score smallint;

-- Must produce exactly what fingerprint() in src/lib/decisions.ts produces.
create or replace function public.record_fingerprint(p_record_id text)
returns text
language sql
stable
set search_path = ''
as $$
  select p.name_key || '|' || coalesce(to_char(p.dob, 'YYYY-MM-DD'), '')
  from public.participants p
  where p.record_id = p_record_id;
$$;

revoke all on function public.record_fingerprint(text) from public, anon;
grant execute on function public.record_fingerprint(text) to authenticated;

-- Stamped by the database on insert, so fingerprints can't be faked from the browser.
create or replace function public.stamp_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.reviewed_by   := lower(auth.jwt() ->> 'email');
  new.reviewed_at   := now();
  new.fingerprint_a := public.record_fingerprint(new.record_a);
  new.fingerprint_b := public.record_fingerprint(new.record_b);
  new.score := (
    select m.score from public.match_candidates m
    where m.record_a = new.record_a and m.record_b = new.record_b
  );
  return new;
end;
$$;

-- Backfill: decisions made so far are assumed to be about the data uploaded now.
-- Decisions about records that aren't in the current data stay null (never treated
-- as mismatched).
update public.decisions d
set fingerprint_a = public.record_fingerprint(d.record_a),
    fingerprint_b = public.record_fingerprint(d.record_b),
    score = (
      select m.score from public.match_candidates m
      where m.record_a = d.record_a and m.record_b = d.record_b
    );
