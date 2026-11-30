-- Migration 0018: Intern account access requests & multi-provider AI connections

create table if not exists public.account_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  clerk_user_id text null,
  full_name text not null default '',
  office text not null default '',
  auth_provider text not null default 'email' check (auth_provider in ('email', 'google')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  reviewed_at timestamptz null
);

alter table public.account_requests enable row level security;

-- Admin-only access via server-side service role; deny direct anon/authenticated access
drop policy if exists "account_requests_no_direct_access" on public.account_requests;
create policy "account_requests_no_direct_access"
  on public.account_requests
  for all
  to anon, authenticated
  using (false)
  with check (false);

create index if not exists account_requests_status_created_idx
  on public.account_requests (status, created_at desc);

alter table public.admin_settings
  add column if not exists ai_routing_mode text not null default 'manual',
  add column if not exists ai_providers_json jsonb not null default '[]'::jsonb;
