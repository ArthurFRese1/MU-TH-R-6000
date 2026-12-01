create table if not exists public.personal_pdfs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  -- Keep removed memberships from cascading into Storage-backed personal files.
  owner_member_id uuid,
  storage_path text not null unique,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  mime_type text not null default 'application/pdf' check (mime_type = 'application/pdf'),
  byte_size bigint not null check (byte_size between 1 and 52428800),
  uploaded_at timestamptz not null default now(),
  check (storage_path like 'personal-pdfs/' || owner_user_id::text || '/%')
);

create index if not exists personal_pdfs_owner_uploaded_idx
  on public.personal_pdfs (owner_user_id, owner_member_id, uploaded_at desc);

alter table public.personal_pdfs enable row level security;

create or replace function public.can_access_personal_pdf(p_pdf_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.personal_pdfs p
    where p.id = p_pdf_id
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

revoke all on function public.can_access_personal_pdf(uuid) from public;
grant execute on function public.can_access_personal_pdf(uuid) to authenticated;

drop policy if exists "Users read their own private PDFs" on public.personal_pdfs;
create policy "Users read their own private PDFs"
  on public.personal_pdfs for select to authenticated
  using (owner_user_id = auth.uid() and public.can_access_personal_pdf(id));

drop policy if exists "Users add PDFs to their own identity" on public.personal_pdfs;
create policy "Users add PDFs to their own identity"
  on public.personal_pdfs for insert to authenticated
  with check (
    owner_user_id = auth.uid()
    and (
      (owner_member_id is null and public.is_registered_master())
      or exists (
        select 1 from public.campaign_members m
        where m.id = owner_member_id
          and m.user_id = auth.uid()
          and not m.is_blocked
      )
    )
  );

drop policy if exists "Users delete their own private PDFs" on public.personal_pdfs;
create policy "Users delete their own private PDFs"
  on public.personal_pdfs for delete to authenticated
  using (owner_user_id = auth.uid() and public.can_access_personal_pdf(id));

revoke all on public.personal_pdfs from anon, authenticated;
grant select, insert, delete on public.personal_pdfs to authenticated;

create or replace function public.reject_personal_pdf_metadata_delete_while_object_exists()
returns trigger
language plpgsql
security definer
set search_path = storage, public, pg_temp
as $$
begin
  if exists (
    select 1 from storage.objects o
    where o.bucket_id = 'campaign-files' and o.name = old.storage_path
  ) then
    raise exception 'Remova o objeto do bucket privado antes de apagar seu registro.';
  end if;
  return old;
end;
$$;

drop trigger if exists protect_personal_pdf_object_on_delete on public.personal_pdfs;
create trigger protect_personal_pdf_object_on_delete
  before delete on public.personal_pdfs
  for each row execute function public.reject_personal_pdf_metadata_delete_while_object_exists();

revoke all on function public.reject_personal_pdf_metadata_delete_while_object_exists() from public;

drop policy if exists "MU/TH/R personal PDF read" on storage.objects;
create policy "MU/TH/R personal PDF read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'campaign-files'
    and exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name and public.can_access_personal_pdf(p.id)
    )
  );

drop policy if exists "MU/TH/R personal PDF upload" on storage.objects;
create policy "MU/TH/R personal PDF upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'campaign-files'
    and exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name
        and p.owner_user_id = auth.uid()
        and public.can_access_personal_pdf(p.id)
    )
  );

drop policy if exists "MU/TH/R personal PDF delete" on storage.objects;
create policy "MU/TH/R personal PDF delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'campaign-files'
    and exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name and public.can_access_personal_pdf(p.id)
    )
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
    or exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name and public.can_access_personal_pdf(p.id)
    )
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
    or exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name
        and p.owner_user_id = auth.uid()
        and public.can_access_personal_pdf(p.id)
    )
  );

drop policy if exists "MU/TH/R restrict campaign file update" on storage.objects;
create policy "MU/TH/R restrict campaign file update"
  on storage.objects as restrictive for update to authenticated
  using (
    bucket_id <> 'campaign-files'
    or exists (
      select 1 from public.campaign_files f
      where f.storage_path = name and public.is_campaign_owner(f.campaign_id)
    )
  )
  with check (
    bucket_id <> 'campaign-files'
    or exists (
      select 1 from public.campaign_files f
      where f.storage_path = name and public.is_campaign_owner(f.campaign_id)
    )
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
    or exists (
      select 1 from public.personal_pdfs p
      where p.storage_path = name and public.can_access_personal_pdf(p.id)
    )
  );
