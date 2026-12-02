create table if not exists public.campaign_call_permissions (
  campaign_id uuid primary key references public.campaigns (id) on delete cascade,
  members_can_share_screen boolean not null default false,
  members_can_share_audio boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id)
);

alter table public.campaign_call_permissions enable row level security;

drop policy if exists "Campaign owners and active members can read call permissions"
  on public.campaign_call_permissions;

create policy "Campaign owners and active members can read call permissions"
  on public.campaign_call_permissions for select to authenticated
  using (public.is_campaign_owner(campaign_id) or public.is_campaign_member(campaign_id));

drop policy if exists "Campaign owners can create call permissions"
  on public.campaign_call_permissions;

create policy "Campaign owners can create call permissions"
  on public.campaign_call_permissions for insert to authenticated
  with check (public.is_campaign_owner(campaign_id) and updated_by = auth.uid());

drop policy if exists "Campaign owners can update call permissions"
  on public.campaign_call_permissions;

create policy "Campaign owners can update call permissions"
  on public.campaign_call_permissions for update to authenticated
  using (public.is_campaign_owner(campaign_id))
  with check (public.is_campaign_owner(campaign_id) and updated_by = auth.uid());

revoke all on public.campaign_call_permissions from anon, authenticated;
grant select on public.campaign_call_permissions to authenticated;
grant insert (campaign_id, members_can_share_screen, members_can_share_audio, updated_by)
  on public.campaign_call_permissions to authenticated;
grant update (members_can_share_screen, members_can_share_audio, updated_at, updated_by)
  on public.campaign_call_permissions to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.campaign_call_permissions;
exception
  when duplicate_object then null;
end;
$$;
