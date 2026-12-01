-- Resolve private PDF ownership from Storage policies without requiring a direct
-- metadata-table read in the Storage request context.
create or replace function public.can_access_personal_pdf_path(p_storage_path text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.personal_pdfs p
    where p.storage_path = p_storage_path
      and p.owner_user_id = auth.uid()
      and (
        (p.owner_member_id is null and public.is_registered_master())
        or exists (
          select 1
          from public.campaign_members m
          where m.id = p.owner_member_id
            and m.user_id = auth.uid()
            and not m.is_blocked
        )
      )
  );
$$;

revoke all on function public.can_access_personal_pdf_path(text) from public;
grant execute on function public.can_access_personal_pdf_path(text) to authenticated;

drop policy if exists "MU/TH/R personal PDF read" on storage.objects;
create policy "MU/TH/R personal PDF read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'campaign-files'
    and public.can_access_personal_pdf_path(name)
  );

drop policy if exists "MU/TH/R personal PDF upload" on storage.objects;
create policy "MU/TH/R personal PDF upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'campaign-files'
    and public.can_access_personal_pdf_path(name)
  );

drop policy if exists "MU/TH/R personal PDF delete" on storage.objects;
create policy "MU/TH/R personal PDF delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'campaign-files'
    and public.can_access_personal_pdf_path(name)
  );

drop policy if exists "MU/TH/R restrict campaign file read" on storage.objects;
create policy "MU/TH/R restrict campaign file read"
  on storage.objects as restrictive for select to authenticated
  using (
    bucket_id <> 'campaign-files'
    or exists (
      select 1 from public.campaign_files f
      where f.storage_path = name
        and (public.is_campaign_owner(f.campaign_id) or public.can_read_campaign_file(f.id))
    )
    or public.can_access_personal_pdf_path(name)
  );

drop policy if exists "MU/TH/R restrict campaign file upload" on storage.objects;
create policy "MU/TH/R restrict campaign file upload"
  on storage.objects as restrictive for insert to authenticated
  with check (
    bucket_id <> 'campaign-files'
    or exists (
      select 1 from public.campaign_files f
      where f.storage_path = name
        and f.uploaded_by = auth.uid()
        and public.is_campaign_owner(f.campaign_id)
    )
    or public.can_access_personal_pdf_path(name)
  );

drop policy if exists "MU/TH/R restrict campaign file delete" on storage.objects;
create policy "MU/TH/R restrict campaign file delete"
  on storage.objects as restrictive for delete to authenticated
  using (
    bucket_id <> 'campaign-files'
    or exists (
      select 1 from public.campaign_files f
      where f.storage_path = name and public.is_campaign_owner(f.campaign_id)
    )
    or public.can_access_personal_pdf_path(name)
  );
