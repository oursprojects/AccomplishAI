-- A private hash chain per report. Only digests and revision metadata are kept.
create table public.report_integrity (
  report_id uuid not null references public.reports(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  revision bigint not null,
  recorded_at timestamptz not null,
  content_hash text not null check (length(content_hash) = 64),
  previous_hash text check (previous_hash is null or length(previous_hash) = 64),
  entry_hash text not null check (length(entry_hash) = 64),
  primary key (report_id, revision)
);

alter table public.report_integrity enable row level security;
revoke all on public.report_integrity from public, anon, authenticated, service_role;
grant select on public.report_integrity to authenticated, service_role;
create policy report_integrity_read_own on public.report_integrity
  for select to authenticated using (user_id = (select private.current_app_user_id()));

create function private.record_report_integrity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  previous public.report_integrity%rowtype;
  next_revision bigint;
  stamp timestamptz := clock_timestamp();
  snapshot_hash text;
begin
  -- An UPDATE already holds the report row lock. Its chain advances in the same transaction.
  select * into previous from public.report_integrity
    where report_id = new.id order by revision desc limit 1;
  next_revision := coalesce(previous.revision, 0) + 1;
  snapshot_hash := encode(sha256(convert_to(jsonb_build_array(new.title, new.structured_data)::text, 'UTF8')), 'hex');
  insert into public.report_integrity
    (report_id, user_id, revision, recorded_at, content_hash, previous_hash, entry_hash)
  values (
    new.id, new.user_id, next_revision, stamp, snapshot_hash, previous.entry_hash,
    encode(sha256(convert_to(jsonb_build_array(new.id, new.user_id, next_revision,
      extract(epoch from stamp), snapshot_hash, previous.entry_hash)::text, 'UTF8')), 'hex')
  );
  return new;
end;
$$;
revoke all on function private.record_report_integrity() from public, anon, authenticated, service_role;

create trigger report_integrity_insert
  after insert on public.reports for each row execute function private.record_report_integrity();
create trigger report_integrity_update
  after update of title, structured_data on public.reports
  for each row when (old.title is distinct from new.title or old.structured_data is distinct from new.structured_data)
  execute function private.record_report_integrity();

create function public.verify_report_integrity(p_report_id uuid, p_user_id uuid)
returns jsonb
language sql stable security invoker
set search_path = pg_catalog
as $$
  with entries as (
    select i.*, lag(i.entry_hash) over (order by i.revision) as expected_previous,
      row_number() over (order by i.revision) as expected_revision
    from public.report_integrity i where i.report_id = p_report_id and i.user_id = p_user_id
  ), summary as (
    select count(*) as revisions,
      bool_and(revision = expected_revision and (previous_hash is not distinct from expected_previous)
        and entry_hash = encode(sha256(convert_to(jsonb_build_array(report_id, user_id, revision,
          extract(epoch from recorded_at), content_hash, previous_hash)::text, 'UTF8')), 'hex')) as links_valid
    from entries
  ), tip as (
    select * from entries order by revision desc limit 1
  )
  select jsonb_build_object(
    'revisions', s.revisions, 'latestHash', t.entry_hash, 'recordedAt', t.recorded_at,
    'status', case when s.revisions = 0 then 'untracked'
      when s.links_valid and t.content_hash = encode(sha256(convert_to(jsonb_build_array(r.title, r.structured_data)::text, 'UTF8')), 'hex')
      then 'verified' else 'mismatch' end
  )
  from public.reports r cross join summary s left join tip t on true
  where r.id = p_report_id and r.user_id = p_user_id;
$$;
revoke all on function public.verify_report_integrity(uuid, uuid) from public, anon;
grant execute on function public.verify_report_integrity(uuid, uuid) to authenticated, service_role;
