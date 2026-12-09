alter table public.profiles
  add column if not exists calendar_days jsonb not null default '[]'::jsonb
  check (jsonb_typeof(calendar_days) = 'array');
