-- Store tagged master & original .docx payloads cleanly in RLS-protected public.templates
-- so template downloads and scans still succeed when Storage RLS uses auth.uid() without service_role.

alter table public.templates
  add column if not exists master_docx_b64 text,
  add column if not exists original_docx_b64 text;
