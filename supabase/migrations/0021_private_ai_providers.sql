begin;

create table public.ai_provider_settings (
  id integer primary key check (id = 1),
  ai_routing_mode text not null default 'manual',
  ai_providers_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.ai_provider_settings enable row level security;
revoke all on public.ai_provider_settings from public, anon, authenticated;
grant select, update on public.ai_provider_settings to authenticated;
grant all on public.ai_provider_settings to service_role;

create policy ai_provider_settings_admin_select on public.ai_provider_settings
  for select to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

create policy ai_provider_settings_admin_update on public.ai_provider_settings
  for update to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com')
  with check ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

insert into public.ai_provider_settings (id, ai_routing_mode, ai_providers_json)
select 1, ai_routing_mode, ai_providers_json
from public.admin_settings
where id = 1;

insert into public.ai_provider_settings (id) values (1) on conflict do nothing;

alter table public.admin_settings
  drop column ai_routing_mode,
  drop column ai_providers_json;

commit;
