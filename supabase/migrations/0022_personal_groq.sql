begin;

create table public.personal_groq_connections (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  encrypted_key text not null check (length(encrypted_key) between 12 and 512),
  key_suffix text not null check (key_suffix ~ '^[A-Za-z0-9_-]{4}$'),
  updated_at timestamptz not null default now()
);

create table public.personal_groq_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('chat_global', 'chat_report', 'generate_report')),
  model text not null,
  created_at timestamptz not null default now()
);

create index personal_groq_usage_user_created_idx
  on public.personal_groq_usage (user_id, created_at desc);

alter table public.personal_groq_connections enable row level security;
alter table public.personal_groq_usage enable row level security;
revoke all on public.personal_groq_connections, public.personal_groq_usage from public, anon, authenticated;
grant select, insert, update, delete on public.personal_groq_connections to authenticated;
grant select, insert on public.personal_groq_usage to authenticated;
grant all on public.personal_groq_connections, public.personal_groq_usage to service_role;

create policy personal_groq_connections_own on public.personal_groq_connections
  for all to authenticated
  using (user_id = (select private.current_app_user_id()))
  with check (user_id = (select private.current_app_user_id()));

create policy personal_groq_usage_select_own on public.personal_groq_usage
  for select to authenticated
  using (user_id = (select private.current_app_user_id()));

create policy personal_groq_usage_insert_own on public.personal_groq_usage
  for insert to authenticated
  with check (user_id = (select private.current_app_user_id()));

commit;
