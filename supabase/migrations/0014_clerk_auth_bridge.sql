-- Applied Clerk Auth bridge migration (columns, backfills, private RLS helpers, and policies).

alter table public.profiles
  add column if not exists clerk_user_id text unique,
  add column if not exists email text,
  add column if not exists holiday_mondays jsonb not null default '[]'::jsonb;

create unique index if not exists profiles_email_lower_uidx
  on public.profiles (lower(email))
  where email is not null;

alter table public.profiles
  alter column id set default gen_random_uuid();

-- Backfill email and holiday_mondays from auth.users for existing users.
insert into public.profiles (id, email, holiday_mondays)
select
  u.id,
  lower(u.email),
  case
    when jsonb_typeof(u.raw_user_meta_data->'holiday_mondays') = 'array'
    then u.raw_user_meta_data->'holiday_mondays'
    else '[]'::jsonb
  end
from auth.users u
on conflict (id) do update
  set
    email = coalesce(nullif(public.profiles.email, ''), lower(excluded.email)),
    holiday_mondays = case
      when jsonb_array_length(public.profiles.holiday_mondays) = 0
        and jsonb_array_length(excluded.holiday_mondays) > 0
      then excluded.holiday_mondays
      else public.profiles.holiday_mondays
    end;

insert into public.user_quotas (user_id, email)
select p.id, coalesce(p.email, '')
from public.profiles p
on conflict (user_id) do update
  set email = case
    when coalesce(public.user_quotas.email, '') = '' then excluded.email
    else public.user_quotas.email
  end;

create or replace function public.try_parse_uuid(input_text text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  if input_text is null or input_text = '' then
    return null;
  end if;
  return input_text::uuid;
exception when others then
  return null;
end;
$$;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.current_app_user_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.try_parse_uuid(nullif(auth.jwt()->>'sub', '')),
    (
      select p.id
      from public.profiles p
      where p.clerk_user_id = nullif(auth.jwt()->>'sub', '')
      limit 1
    )
  );
$$;

create or replace function private.current_app_user_email()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    case
      when lower(coalesce(auth.jwt()->>'email_verified', '')) in ('true', '1')
        or coalesce(auth.jwt()->>'aal', '') <> ''
      then nullif(lower(trim(auth.jwt()->>'email')), '')
      else null
    end,
    (
      select nullif(lower(trim(p.email)), '')
      from public.profiles p
      where p.id = private.current_app_user_id()
      limit 1
    ),
    ''
  );
$$;

revoke all on function private.current_app_user_id() from public, anon;
grant execute on function private.current_app_user_id() to authenticated;
revoke all on function private.current_app_user_email() from public, anon;
grant execute on function private.current_app_user_email() to authenticated;

create or replace function public.sync_clerk_profile(
  p_first_name text default '',
  p_last_name text default ''
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub text := nullif(trim(coalesce(auth.jwt()->>'sub', '')), '');
  v_email text := nullif(lower(trim(coalesce(auth.jwt()->>'email', ''))), '');
  v_email_verified boolean := lower(coalesce(auth.jwt()->>'email_verified', '')) in ('true', '1');
  v_profile public.profiles;
  v_upper_first_last text := upper(trim(concat_ws(' ', nullif(trim(p_first_name), ''), nullif(trim(p_last_name), ''))));
  v_upper_last_first text := case
    when nullif(trim(p_last_name), '') is not null and nullif(trim(p_first_name), '') is not null
    then upper(trim(p_last_name) || ', ' || trim(p_first_name))
    else ''
  end;
begin
  if v_sub is null then
    raise exception 'Unauthorized';
  end if;

  select * into v_profile
  from public.profiles
  where clerk_user_id = v_sub
  limit 1;

  if found then
    if coalesce(v_profile.email, '') = '' and v_email is not null and v_email_verified then
      update public.profiles
      set email = v_email, updated_at = now()
      where id = v_profile.id
      returning * into v_profile;
    end if;
    return v_profile;
  end if;

  if v_email is not null and v_email_verified then
    select * into v_profile
    from public.profiles
    where lower(email) = v_email
      and clerk_user_id is null
    limit 1;

    if found then
      update public.profiles
      set clerk_user_id = v_sub, updated_at = now()
      where id = v_profile.id
      returning * into v_profile;

      insert into public.user_quotas (user_id, email)
      values (v_profile.id, v_email)
      on conflict (user_id) do update
        set email = coalesce(nullif(public.user_quotas.email, ''), excluded.email);

      return v_profile;
    end if;
  end if;

  insert into public.profiles (
    clerk_user_id,
    email,
    name_last_first,
    name_first_last
  )
  values (
    v_sub,
    case when v_email_verified then v_email else null end,
    v_upper_last_first,
    v_upper_first_last
  )
  on conflict (clerk_user_id) do update
    set updated_at = now()
  returning * into v_profile;

  insert into public.user_quotas (user_id, email)
  values (v_profile.id, coalesce(case when v_email_verified then v_email else '' end, ''))
  on conflict (user_id) do nothing;

  return v_profile;
end;
$$;

revoke all on function public.sync_clerk_profile(text, text) from public, anon;
grant execute on function public.sync_clerk_profile(text, text) to authenticated;

alter policy "admin_settings_insert_admin" on public.admin_settings
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "admin_settings_update_admin" on public.admin_settings
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com')
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "profiles_select_own" on public.profiles
  using ((select private.current_app_user_id()) = id);

alter policy "profiles_select_admin" on public.profiles
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "profiles_insert_own" on public.profiles
  with check ((select private.current_app_user_id()) = id);

alter policy "profiles_insert_admin" on public.profiles
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "profiles_update_own" on public.profiles
  using ((select private.current_app_user_id()) = id)
  with check ((select private.current_app_user_id()) = id);

alter policy "profiles_update_admin" on public.profiles
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com')
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "templates_select_own" on public.templates
  using ((select private.current_app_user_id()) = user_id);

alter policy "templates_insert_own" on public.templates
  with check ((select private.current_app_user_id()) = user_id);

alter policy "templates_update_own" on public.templates
  using ((select private.current_app_user_id()) = user_id)
  with check ((select private.current_app_user_id()) = user_id);

alter policy "templates_delete_own" on public.templates
  using ((select private.current_app_user_id()) = user_id);

alter policy "reports_select_own" on public.reports
  using ((select private.current_app_user_id()) = user_id);

alter policy "reports_select_admin" on public.reports
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "reports_insert_own" on public.reports
  with check (
    (select private.current_app_user_id()) = user_id
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select private.current_app_user_id())
      )
    )
  );

alter policy "reports_update_own" on public.reports
  using ((select private.current_app_user_id()) = user_id)
  with check (
    (select private.current_app_user_id()) = user_id
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select private.current_app_user_id())
      )
    )
  );

alter policy "reports_delete_own" on public.reports
  using ((select private.current_app_user_id()) = user_id);

alter policy "user_quotas_select_own_or_admin" on public.user_quotas
  using (
    (select private.current_app_user_id()) = user_id
    or (select private.current_app_user_email()) = 'mikorynosantiago@gmail.com'
  );

alter policy "user_quotas_insert_admin" on public.user_quotas
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "user_quotas_update_admin" on public.user_quotas
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com')
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "user_quotas_delete_admin" on public.user_quotas
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "prompt_usage_logs_select_own_or_admin" on public.prompt_usage_logs
  using (
    (select private.current_app_user_id()) = user_id
    or (select private.current_app_user_email()) = 'mikorynosantiago@gmail.com'
  );

alter policy "prompt_usage_logs_insert_own" on public.prompt_usage_logs
  with check ((select private.current_app_user_id()) = user_id);

alter policy "prompt_usage_logs_delete_admin" on public.prompt_usage_logs
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

alter policy "workspace_drafts_select_own" on public.workspace_drafts
  using ((select private.current_app_user_id()) = user_id);

alter policy "workspace_drafts_insert_own" on public.workspace_drafts
  with check (
    (select private.current_app_user_id()) = user_id
    and (
      report_id is null
      or exists (
        select 1 from public.reports r
        where r.id = report_id and r.user_id = (select private.current_app_user_id())
      )
    )
  );

alter policy "workspace_drafts_update_own" on public.workspace_drafts
  using ((select private.current_app_user_id()) = user_id)
  with check (
    (select private.current_app_user_id()) = user_id
    and (
      report_id is null
      or exists (
        select 1 from public.reports r
        where r.id = report_id and r.user_id = (select private.current_app_user_id())
      )
    )
  );

alter policy "workspace_drafts_delete_own" on public.workspace_drafts
  using ((select private.current_app_user_id()) = user_id);
