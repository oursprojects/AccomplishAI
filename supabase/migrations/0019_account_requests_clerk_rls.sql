-- Migration 0019: Clerk JWT admin RLS + SECURITY DEFINER RPCs for account_requests
-- Ensures intern request creation, status lookup, and admin review work cleanly both with and without SUPABASE_SERVICE_ROLE_KEY.

alter table if exists public.account_requests enable row level security;

drop policy if exists "account_requests_no_direct_access" on public.account_requests;
drop policy if exists "account_requests_admin_all" on public.account_requests;

create policy "account_requests_admin_all"
  on public.account_requests
  for all
  to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com')
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

create or replace function public.get_account_request_status(p_email text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select ar.status
      from public.account_requests ar
      where lower(ar.email) = lower(trim(coalesce(p_email, '')))
      limit 1
    ),
    'none'
  );
$$;

revoke all on function public.get_account_request_status(text) from public;
grant execute on function public.get_account_request_status(text) to anon, authenticated;

create or replace function public.submit_intern_account_request(
  p_email text,
  p_clerk_user_id text default null,
  p_full_name text default '',
  p_office text default 'DNX',
  p_auth_provider text default 'email'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_provider text := case when p_auth_provider = 'google' then 'google' else 'email' end;
  v_existing_status text;
begin
  if v_email is null or v_email not like '%@%' then
    raise exception 'INVALID_EMAIL';
  end if;

  if v_email = 'mikorynosantiago@gmail.com' or exists (
    select 1 from public.profiles p where lower(coalesce(p.email, '')) = v_email
  ) then
    if not exists (
      select 1 from public.account_requests ar
      where lower(ar.email) = v_email and ar.status = 'rejected'
    ) then
      return 'account_exists';
    end if;
  end if;

  select ar.status into v_existing_status
  from public.account_requests ar
  where lower(ar.email) = v_email
  limit 1;

  if v_existing_status = 'pending' then
    update public.account_requests
    set
      clerk_user_id = coalesce(nullif(trim(coalesce(p_clerk_user_id, '')), ''), clerk_user_id),
      full_name = case when trim(coalesce(p_full_name, '')) <> '' then trim(p_full_name) else full_name end
    where lower(email) = v_email;
    return 'already_pending';
  end if;

  insert into public.account_requests (
    email,
    clerk_user_id,
    full_name,
    office,
    auth_provider,
    status,
    notes,
    reviewed_at
  )
  values (
    v_email,
    nullif(trim(coalesce(p_clerk_user_id, '')), ''),
    trim(coalesce(p_full_name, '')),
    coalesce(nullif(trim(coalesce(p_office, '')), ''), 'DNX'),
    v_provider,
    'pending',
    '',
    null
  )
  on conflict (email) do update
    set
      clerk_user_id = coalesce(excluded.clerk_user_id, public.account_requests.clerk_user_id),
      full_name = case when excluded.full_name <> '' then excluded.full_name else public.account_requests.full_name end,
      office = case when excluded.office <> '' then excluded.office else public.account_requests.office end,
      auth_provider = excluded.auth_provider,
      status = 'pending',
      notes = '',
      created_at = now(),
      reviewed_at = null;

  return 'created';
end;
$$;

revoke all on function public.submit_intern_account_request(text, text, text, text, text) from public;
grant execute on function public.submit_intern_account_request(text, text, text, text, text) to anon, authenticated;

-- Allow signed-in interns to delete their own account row cleanly even without service_role key
drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles
  for delete
  to authenticated
  using (
    id = (select private.current_app_user_id())
    and lower(coalesce((select private.current_app_user_email()), '')) <> 'mikorynosantiago@gmail.com'
  );

