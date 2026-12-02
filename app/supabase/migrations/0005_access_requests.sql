-- SOMA review app: people can sign up on the website; current reviewers approve them.
-- Run after 0004 in the Supabase SQL Editor.
--
-- How it works
--   * Anyone can create an account on /signup (Supabase Auth, email must be confirmed).
--   * A confirmed account that isn't in public.reviewers is an access request. It can
--     sign in but sees no data (RLS still requires is_reviewer()).
--   * Reviewers see requests on the People page and approve or decline them through the
--     functions below. Only reviewers can call them; each checks is_reviewer() itself.
--   * Only confirmed emails can be approved, so nobody can sign up with someone else's
--     address and get approved in their place.

alter table public.reviewers add column if not exists approved_by text;

-- Confirmed accounts waiting for approval.
create or replace function public.list_access_requests()
returns table (email text, display_name text, requested_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select lower(u.email)::text,
           nullif(trim(u.raw_user_meta_data ->> 'display_name'), '')::text,
           u.created_at
    from auth.users u
    where u.email is not null
      and u.email_confirmed_at is not null
      and not exists (select 1 from public.reviewers r where r.email = lower(u.email))
    order by u.created_at;
end;
$$;

create or replace function public.approve_access(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select nullif(trim(u.raw_user_meta_data ->> 'display_name'), '') into v_name
  from auth.users u
  where lower(u.email) = lower(p_email) and u.email_confirmed_at is not null;
  if not found then
    raise exception 'no confirmed account for that email' using errcode = 'P0002';
  end if;
  insert into public.reviewers (email, display_name, approved_by)
  values (lower(p_email), v_name, lower(auth.jwt() ->> 'email'))
  on conflict (email) do nothing;
end;
$$;

-- Declining deletes the account, so the person can ask again later if it was a mistake.
create or replace function public.decline_access(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if exists (select 1 from public.reviewers r where r.email = lower(p_email)) then
    raise exception 'that person is already a reviewer' using errcode = 'P0001';
  end if;
  delete from auth.users u where lower(u.email) = lower(p_email);
end;
$$;

-- Takes away access (the account stays and shows up as a request again).
create or replace function public.remove_reviewer(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_reviewer() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if lower(p_email) = lower(auth.jwt() ->> 'email') then
    raise exception 'you can''t remove yourself' using errcode = 'P0001';
  end if;
  delete from public.reviewers r where r.email = lower(p_email);
end;
$$;

revoke all on function public.list_access_requests() from public, anon;
revoke all on function public.approve_access(text) from public, anon;
revoke all on function public.decline_access(text) from public, anon;
revoke all on function public.remove_reviewer(text) from public, anon;
grant execute on function public.list_access_requests() to authenticated;
grant execute on function public.approve_access(text) to authenticated;
grant execute on function public.decline_access(text) to authenticated;
grant execute on function public.remove_reviewer(text) to authenticated;
