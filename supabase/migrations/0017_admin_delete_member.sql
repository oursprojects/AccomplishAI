-- Allow the admin account to delete intern accounts (profiles and child tables).
drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin" on public.profiles
  for delete to authenticated
  using (
    (select private.current_app_user_email()) = 'mikorynosantiago@gmail.com'
    and id <> (select private.current_app_user_id())
  );

drop policy if exists "reports_delete_admin" on public.reports;
create policy "reports_delete_admin" on public.reports
  for delete to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

drop policy if exists "templates_delete_admin" on public.templates;
create policy "templates_delete_admin" on public.templates
  for delete to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');

drop policy if exists "workspace_drafts_delete_admin" on public.workspace_drafts;
create policy "workspace_drafts_delete_admin" on public.workspace_drafts
  for delete to authenticated
  using ((select private.current_app_user_email()) = 'mikorynosantiago@gmail.com');
