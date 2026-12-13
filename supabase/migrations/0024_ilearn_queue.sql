begin;
create table public.ilearn_queue (
  report_id uuid primary key references public.reports(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  connection_id uuid not null,
  run_at timestamptz not null,
  week integer not null check (week > 0),
  payload text,
  state text not null default 'scheduled'
    check (state in ('scheduled','checking','submitted','existing','draft','verify','changed','expired','cancelled')),
  updated_at timestamptz not null default now()
);
alter table public.ilearn_queue enable row level security;
revoke all on public.ilearn_queue from public, anon, authenticated;
grant select,insert,update,delete on public.ilearn_queue to service_role;
create index ilearn_jobs_due on public.ilearn_queue(run_at) where state='scheduled';
create index ilearn_jobs_owner on public.ilearn_queue(user_id);
commit;
