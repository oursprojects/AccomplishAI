-- Run once in Supabase SQL Editor (or via `supabase db push`) to allow brand-new Clerk / Google users
-- to provision profiles without requiring a corresponding row in `auth.users`.

alter table public.profiles drop constraint if exists profiles_id_fkey;

alter table public.templates drop constraint if exists templates_user_id_fkey;
alter table public.templates
  add constraint templates_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.reports drop constraint if exists reports_user_id_fkey;
alter table public.reports
  add constraint reports_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.user_quotas drop constraint if exists user_quotas_user_id_fkey;
alter table public.user_quotas
  add constraint user_quotas_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.prompt_usage_logs drop constraint if exists prompt_usage_logs_user_id_fkey;
alter table public.prompt_usage_logs
  add constraint prompt_usage_logs_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;

alter table public.workspace_drafts drop constraint if exists workspace_drafts_user_id_fkey;
alter table public.workspace_drafts
  add constraint workspace_drafts_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete cascade;
