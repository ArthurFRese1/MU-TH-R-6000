-- MU/TH/R 6000 - INVESTIGAÇÃO.SYS
-- Additive, re-runnable schema for campaign investigation boards.
-- Run in the Supabase SQL Editor after the existing campaign schema.

begin;

create table if not exists public.inv_boards (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inv_boards_campaign_updated_idx
  on public.inv_boards (campaign_id, updated_at desc);

create table if not exists public.inv_characters (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  normalized_name text not null,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  unique (campaign_id, normalized_name),
  unique (id, campaign_id)
);

create table if not exists public.inv_devices (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  character_id uuid not null,
  member_id uuid not null references public.campaign_members (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  approved_by uuid references auth.users (id),
  connected_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (character_id, campaign_id)
    references public.inv_characters (id, campaign_id) on delete cascade
);
alter table public.inv_devices drop constraint if exists inv_devices_campaign_id_member_id_key;
alter table public.inv_devices drop constraint if exists inv_devices_campaign_id_user_id_key;
create unique index if not exists inv_devices_active_member_idx
  on public.inv_devices (campaign_id, member_id) where revoked_at is null;
create unique index if not exists inv_devices_active_user_idx
  on public.inv_devices (campaign_id, user_id) where revoked_at is null;
create index if not exists inv_devices_campaign_character_idx
  on public.inv_devices (campaign_id, character_id) where revoked_at is null;

create table if not exists public.inv_join_requests (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  character_id uuid not null,
  requester_member_id uuid not null references public.campaign_members (id) on delete cascade,
  requester_user_id uuid not null references auth.users (id) on delete cascade,
  requested_name text not null check (char_length(btrim(requested_name)) between 1 and 60),
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id),
  foreign key (character_id, campaign_id)
    references public.inv_characters (id, campaign_id) on delete cascade
);
create unique index if not exists inv_join_requests_one_pending_member_idx
  on public.inv_join_requests (requester_member_id) where status = 'pending';
create index if not exists inv_join_requests_campaign_status_idx
  on public.inv_join_requests (campaign_id, status, created_at);

create table if not exists public.inv_categories (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  color text not null check (color in ('#a94442', '#c67d32', '#b49a36', '#5c7f54', '#536c86', '#765c84', '#76604d', '#777777')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  unique (campaign_id, name)
);
create index if not exists inv_categories_campaign_idx on public.inv_categories (campaign_id);

create table if not exists public.inv_items (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  board_id uuid not null references public.inv_boards (id) on delete cascade,
  item_kind text not null check (item_kind in ('note', 'document', 'image', 'quote', 'lead', 'person')),
  title text not null default '' check (char_length(title) <= 200),
  content text not null default '' check (char_length(content) <= 10000),
  tags text[] not null default '{}'
    check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  storage_path text,
  x double precision not null default 180 check (x > '-Infinity'::double precision and x < 'Infinity'::double precision),
  y double precision not null default 160 check (y > '-Infinity'::double precision and y < 'Infinity'::double precision),
  width double precision not null default 280 check (width between 120 and 1000),
  height double precision not null default 190 check (height between 100 and 700),
  hidden boolean not null default false,
  deleted_at timestamptz,
  deleted_by_user_id uuid references auth.users (id),
  author_role text not null check (author_role in ('master', 'player')),
  author_user_id uuid not null references auth.users (id),
  author_member_id uuid references public.campaign_members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inv_items_board_idx on public.inv_items (board_id, created_at);
create index if not exists inv_items_campaign_idx on public.inv_items (campaign_id, board_id);

create table if not exists public.inv_wires (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  board_id uuid not null references public.inv_boards (id) on delete cascade,
  source_item_id uuid not null references public.inv_items (id) on delete cascade,
  target_item_id uuid not null references public.inv_items (id) on delete cascade,
  category_id uuid references public.inv_categories (id) on delete set null,
  label text not null default '' check (char_length(label) <= 240),
  "offset" double precision not null default 0 check ("offset" between -300 and 300),
  hidden boolean not null default false,
  deleted_at timestamptz,
  deleted_by_user_id uuid references auth.users (id),
  author_role text not null check (author_role in ('master', 'player')),
  author_user_id uuid not null references auth.users (id),
  author_member_id uuid references public.campaign_members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source_item_id <> target_item_id)
);
create index if not exists inv_wires_board_idx on public.inv_wires (board_id, created_at);

create or replace function public.inv_normalize_name(p_name text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select btrim(regexp_replace(
    translate(lower(btrim(coalesce(p_name, ''))),
      'áàãâäéèêëíìîïóòõôöúùûüçñ',
      'aaaaaeeeeiiiiooooouuuucn'),
    '[[:space:]]+', ' ', 'g'
  ));
$$;

create or replace function public.inv_is_campaign_master(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select public.is_campaign_owner(p_campaign_id);
$$;

create or replace function public.inv_is_campaign_member(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.inv_devices d
    join public.campaign_members m on m.id = d.member_id
    where d.campaign_id = p_campaign_id
      and d.user_id = auth.uid()
      and d.revoked_at is null
      and not m.is_blocked
      and m.user_id = auth.uid()
  );
$$;

create or replace function public.inv_can_access_campaign(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select public.inv_is_campaign_master(p_campaign_id)
    or public.inv_is_campaign_member(p_campaign_id);
$$;

create or replace function public.inv_can_access_board(p_board_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from public.inv_boards b
    where b.id = p_board_id and public.inv_can_access_campaign(b.campaign_id)
  );
$$;

create or replace function public.inv_register_device(p_campaign_id uuid, p_member_id uuid, p_retry boolean default false)
returns table(status text, character_id uuid, character_name text, request_id uuid)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_name text;
  v_normalized_name text;
  v_character_id uuid;
  v_character_name text;
  v_request_id uuid;
  v_device_user_id uuid;
  v_created boolean := false;
begin
  if auth.uid() is null or public.inv_is_campaign_master(p_campaign_id) then
    raise exception 'Esta identidade não pode se registrar como participante.';
  end if;

  select m.player_name
  into v_name
  from public.campaign_members m
  where m.id = p_member_id
    and m.campaign_id = p_campaign_id
    and m.user_id = auth.uid()
    and not m.is_blocked;

  if not found then
    raise exception 'A participação está inativa ou não pertence a esta identidade.';
  end if;

  v_normalized_name := public.inv_normalize_name(v_name);
  if v_normalized_name = '' then
    raise exception 'O nome da participação está vazio.';
  end if;

  select d.character_id, c.display_name, d.user_id
  into v_character_id, v_character_name, v_device_user_id
  from public.inv_devices d
  join public.inv_characters c on c.id = d.character_id
  where d.campaign_id = p_campaign_id
    and d.member_id = p_member_id
    and d.revoked_at is null
  limit 1;
  if found then
    if v_device_user_id <> auth.uid() then
      if exists (
        select 1 from public.campaign_members m
        where m.id = p_member_id
          and m.campaign_id = p_campaign_id
          and m.user_id = v_device_user_id
          and not m.is_blocked
      ) then
        raise exception 'A participação está vinculada a outra identidade ativa.';
      end if;
      update public.inv_devices d
      set user_id = auth.uid(), connected_at = now()
      where d.campaign_id = p_campaign_id
        and d.member_id = p_member_id
        and d.revoked_at is null;
    end if;
    return query select 'active'::text, v_character_id, v_character_name, null::uuid;
    return;
  end if;

  select r.id, r.character_id, c.display_name
  into v_request_id, v_character_id, v_character_name
  from public.inv_join_requests r
  join public.inv_characters c on c.id = r.character_id
  where r.campaign_id = p_campaign_id
    and r.requester_member_id = p_member_id
    and r.status = 'pending'
  limit 1;
  if found then
    return query select 'pending'::text, v_character_id, v_character_name, v_request_id;
    return;
  end if;

  insert into public.inv_characters (campaign_id, display_name, normalized_name, created_by)
  values (p_campaign_id, btrim(v_name), v_normalized_name, auth.uid())
  on conflict (campaign_id, normalized_name) do nothing
  returning id, display_name into v_character_id, v_character_name;

  if found then
    v_created := true;
  else
    select c.id, c.display_name
    into v_character_id, v_character_name
    from public.inv_characters c
    where c.campaign_id = p_campaign_id
      and c.normalized_name = v_normalized_name
    for update;
  end if;

  if v_created then
    insert into public.inv_devices (campaign_id, character_id, member_id, user_id)
    values (p_campaign_id, v_character_id, p_member_id, auth.uid());
    return query select 'active'::text, v_character_id, v_character_name, null::uuid;
    return;
  end if;

  select r.id, r.character_id, c.display_name
  into v_request_id, v_character_id, v_character_name
  from public.inv_join_requests r
  join public.inv_characters c on c.id = r.character_id
  where r.campaign_id = p_campaign_id
    and r.requester_member_id = p_member_id
    and r.status = 'denied'
  order by r.resolved_at desc
  limit 1;
  if found and not p_retry then
    return query select 'denied'::text, v_character_id, v_character_name, v_request_id;
    return;
  end if;

  insert into public.inv_join_requests (
    campaign_id, character_id, requester_member_id, requester_user_id, requested_name
  )
  values (p_campaign_id, v_character_id, p_member_id, auth.uid(), btrim(v_name))
  on conflict (requester_member_id) where status = 'pending'
  do update set requested_name = excluded.requested_name
  returning id into v_request_id;

  return query select 'pending'::text, v_character_id, v_character_name, v_request_id;
end;
$$;

create or replace function public.inv_resolve_join_request(p_request_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_request public.inv_join_requests%rowtype;
begin
  select * into v_request
  from public.inv_join_requests
  where id = p_request_id
  for update;

  if not found or not public.inv_is_campaign_master(v_request.campaign_id) then
    raise exception 'Solicitação não encontrada ou sem permissão.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'Esta solicitação já foi resolvida.';
  end if;
  if not exists (
    select 1 from public.campaign_members m
    where m.id = v_request.requester_member_id
      and m.campaign_id = v_request.campaign_id
      and m.user_id = v_request.requester_user_id
      and not m.is_blocked
  ) then
    raise exception 'A participação solicitante não está mais ativa.';
  end if;

  if p_approve then
    insert into public.inv_devices (
      campaign_id, character_id, member_id, user_id, approved_by
    )
    values (
      v_request.campaign_id,
      v_request.character_id,
      v_request.requester_member_id,
      v_request.requester_user_id,
      auth.uid()
    );
    update public.inv_join_requests
    set status = 'approved', resolved_at = now(), resolved_by = auth.uid()
    where id = p_request_id;
  else
    update public.inv_join_requests
    set status = 'denied', resolved_at = now(), resolved_by = auth.uid()
    where id = p_request_id;
  end if;
end;
$$;

create or replace function public.inv_revoke_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid;
begin
  select campaign_id into v_campaign_id
  from public.inv_devices
  where id = p_device_id;
  if not found or not public.inv_is_campaign_master(v_campaign_id) then
    raise exception 'Dispositivo não encontrado ou sem permissão.';
  end if;

  update public.inv_devices set revoked_at = now()
  where id = p_device_id and revoked_at is null;
end;
$$;

create or replace function public.inv_merge_category(p_category_id uuid, p_target_category_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid;
begin
  select campaign_id into v_campaign_id
  from public.inv_categories where id = p_category_id;
  if not found or not public.inv_is_campaign_master(v_campaign_id) then
    raise exception 'Categoria não encontrada ou sem permissão.';
  end if;
  if p_target_category_id is not null and not exists (
    select 1 from public.inv_categories c
    where c.id = p_target_category_id and c.campaign_id = v_campaign_id
  ) then
    raise exception 'A categoria de destino não pertence a esta campanha.';
  end if;
  if p_target_category_id = p_category_id then
    raise exception 'A categoria não pode ser mesclada nela mesma.';
  end if;

  update public.inv_wires set category_id = p_target_category_id
  where category_id = p_category_id;
  delete from public.inv_categories where id = p_category_id;
end;
$$;

create or replace function public.inv_guard_item()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid;
  v_archived_at timestamptz;
  v_member_id uuid;
begin
  select b.campaign_id, b.archived_at into v_campaign_id, v_archived_at
  from public.inv_boards b where b.id = new.board_id;
  if v_campaign_id is null or new.campaign_id <> v_campaign_id then
    raise exception 'O item não pertence a este mural.';
  end if;
  if v_archived_at is not null then
    raise exception 'Este mural está arquivado e não pode ser alterado.';
  end if;

  if new.storage_path is not null and new.storage_path !~
    ('^' || new.campaign_id::text || '/' || new.board_id::text || '/' || new.id::text || '/[^/]+$') then
    raise exception 'O caminho da imagem não corresponde ao item.';
  end if;

  if tg_op = 'INSERT' then
    if not public.inv_can_access_campaign(new.campaign_id) then
      raise exception 'A identidade não tem acesso a esta investigação.';
    end if;
    new.author_user_id := auth.uid();
    new.created_at := now();
    new.updated_at := now();
    new.deleted_at := null;
    new.deleted_by_user_id := null;
    if public.inv_is_campaign_master(new.campaign_id) then
      new.author_role := 'master';
      new.author_member_id := null;
    else
      select d.member_id into v_member_id
      from public.inv_devices d
      join public.campaign_members m on m.id = d.member_id
      where d.campaign_id = new.campaign_id
        and d.user_id = auth.uid()
        and d.revoked_at is null
        and not m.is_blocked
      limit 1;
      if v_member_id is null then
        raise exception 'O acesso ao mural requer aprovação do mestre.';
      end if;
      new.author_role := 'player';
      new.author_member_id := v_member_id;
      new.hidden := false;
    end if;
    return new;
  end if;

  if new.id <> old.id
    or new.campaign_id <> old.campaign_id
    or new.board_id <> old.board_id
    or new.author_role <> old.author_role
    or new.author_user_id <> old.author_user_id
    or new.author_member_id is distinct from old.author_member_id
    or new.created_at <> old.created_at then
    raise exception 'A identidade e o mural do item são imutáveis.';
  end if;

  if public.inv_is_campaign_master(old.campaign_id) then
    new.updated_at := now();
    if new.deleted_at is distinct from old.deleted_at then
      new.deleted_by_user_id := case when new.deleted_at is null then null else auth.uid() end;
    end if;
    return new;
  end if;

  if not public.inv_is_campaign_member(old.campaign_id) then
    raise exception 'A identidade não tem acesso a esta investigação.';
  end if;

  if old.author_role = 'master' then
    if (to_jsonb(new) - array['x', 'y', 'width', 'height', 'updated_at'])
      is distinct from (to_jsonb(old) - array['x', 'y', 'width', 'height', 'updated_at']) then
      raise exception 'Participantes só podem mover ou redimensionar itens do mestre.';
    end if;
  else
    if (to_jsonb(new) - array['title', 'content', 'tags', 'storage_path', 'x', 'y', 'width', 'height', 'deleted_at', 'deleted_by_user_id', 'updated_at'])
      is distinct from (to_jsonb(old) - array['title', 'content', 'tags', 'storage_path', 'x', 'y', 'width', 'height', 'deleted_at', 'deleted_by_user_id', 'updated_at']) then
      raise exception 'Não é permitido alterar campos protegidos deste item.';
    end if;
    if new.hidden is distinct from old.hidden then
      raise exception 'Participantes não podem ocultar itens.';
    end if;
    if new.storage_path is not null and new.storage_path !~
      ('^' || new.campaign_id::text || '/' || new.board_id::text || '/' || new.id::text || '/[^/]+$') then
      raise exception 'O caminho da imagem não corresponde ao item.';
    end if;
  end if;

  if new.deleted_at is distinct from old.deleted_at then
    if new.deleted_at is null then
      new.deleted_by_user_id := null;
    else
      if old.author_role = 'master' then
        raise exception 'Participantes não podem remover itens do mestre.';
      end if;
      if exists (
        select 1 from public.inv_wires w
        where w.board_id = old.board_id
          and w.deleted_at is null
          and w.author_role = 'master'
          and not w.hidden
          and (w.source_item_id = old.id or w.target_item_id = old.id)
      ) then
        raise exception 'Remova primeiro os fios do mestre conectados a este item.';
      end if;
      new.deleted_by_user_id := auth.uid();
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.inv_guard_wire()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid;
  v_archived_at timestamptz;
  v_member_id uuid;
begin
  select b.campaign_id, b.archived_at into v_campaign_id, v_archived_at
  from public.inv_boards b where b.id = new.board_id;
  if v_campaign_id is null or new.campaign_id <> v_campaign_id then
    raise exception 'O fio não pertence a este mural.';
  end if;
  if v_archived_at is not null then
    raise exception 'Este mural está arquivado e não pode ser alterado.';
  end if;
  if not exists (
    select 1 from public.inv_items i
    where i.id = new.source_item_id and i.board_id = new.board_id
  ) or not exists (
    select 1 from public.inv_items i
    where i.id = new.target_item_id and i.board_id = new.board_id
  ) then
    raise exception 'As duas pontas do fio devem pertencer ao mesmo mural.';
  end if;
  if new.category_id is not null and not exists (
    select 1 from public.inv_categories c
    where c.id = new.category_id and c.campaign_id = new.campaign_id
  ) then
    raise exception 'A categoria do fio pertence a outra campanha.';
  end if;

  if tg_op = 'INSERT' then
    if not public.inv_can_access_campaign(new.campaign_id) then
      raise exception 'A identidade não tem acesso a esta investigação.';
    end if;
    new.author_user_id := auth.uid();
    new.created_at := now();
    new.updated_at := now();
    new.deleted_at := null;
    new.deleted_by_user_id := null;
    if public.inv_is_campaign_master(new.campaign_id) then
      new.author_role := 'master';
      new.author_member_id := null;
    else
      select d.member_id into v_member_id
      from public.inv_devices d
      join public.campaign_members m on m.id = d.member_id
      where d.campaign_id = new.campaign_id
        and d.user_id = auth.uid()
        and d.revoked_at is null
        and not m.is_blocked
      limit 1;
      if v_member_id is null then
        raise exception 'O acesso ao mural requer aprovação do mestre.';
      end if;
      if exists (
        select 1 from public.inv_items i
        where i.id in (new.source_item_id, new.target_item_id)
          and (i.hidden or i.deleted_at is not null)
      ) then
        raise exception 'Participantes só podem conectar itens visíveis.';
      end if;
      new.author_role := 'player';
      new.author_member_id := v_member_id;
      new.hidden := false;
    end if;
    return new;
  end if;

  if new.id <> old.id
    or new.campaign_id <> old.campaign_id
    or new.board_id <> old.board_id
    or new.author_role <> old.author_role
    or new.author_user_id <> old.author_user_id
    or new.author_member_id is distinct from old.author_member_id
    or new.created_at <> old.created_at then
    raise exception 'A identidade e o mural do fio são imutáveis.';
  end if;

  if public.inv_is_campaign_master(old.campaign_id) then
    new.updated_at := now();
    if new.deleted_at is distinct from old.deleted_at then
      new.deleted_by_user_id := case when new.deleted_at is null then null else auth.uid() end;
    end if;
    return new;
  end if;
  if not public.inv_is_campaign_member(old.campaign_id) then
    raise exception 'A identidade não tem acesso a esta investigação.';
  end if;
  if old.author_role = 'master' then
    raise exception 'Participantes não podem alterar ou remover fios do mestre.';
  end if;
  if (to_jsonb(new) - array['source_item_id', 'target_item_id', 'category_id', 'label', 'offset', 'deleted_at', 'deleted_by_user_id', 'updated_at'])
    is distinct from (to_jsonb(old) - array['source_item_id', 'target_item_id', 'category_id', 'label', 'offset', 'deleted_at', 'deleted_by_user_id', 'updated_at']) then
    raise exception 'Não é permitido alterar campos protegidos deste fio.';
  end if;
  if new.hidden is distinct from old.hidden then
    raise exception 'Participantes não podem ocultar fios.';
  end if;
  if new.deleted_at is distinct from old.deleted_at then
    new.deleted_by_user_id := case when new.deleted_at is null then null else auth.uid() end;
  end if;
  if exists (
    select 1 from public.inv_items i
    where i.id in (new.source_item_id, new.target_item_id)
      and (i.hidden or i.deleted_at is not null)
  ) then
    raise exception 'Participantes só podem conectar itens visíveis.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.inv_guard_category()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if not public.inv_can_access_campaign(new.campaign_id) then
      raise exception 'A identidade não tem acesso a esta investigação.';
    end if;
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if not public.inv_is_campaign_master(old.campaign_id) then
      raise exception 'Somente o mestre pode editar a legenda de cores.';
    end if;
    if new.id <> old.id or new.campaign_id <> old.campaign_id then
      raise exception 'A identidade e a campanha da categoria são imutáveis.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.inv_guard_board_campaign()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.campaign_id <> old.campaign_id then
    raise exception 'A campanha do mural é imutável.';
  end if;
  return new;
end;
$$;

drop trigger if exists inv_boards_campaign_guard on public.inv_boards;
create trigger inv_boards_campaign_guard before update of campaign_id on public.inv_boards
for each row execute function public.inv_guard_board_campaign();

drop trigger if exists inv_items_guard on public.inv_items;
create trigger inv_items_guard before insert or update on public.inv_items
for each row execute function public.inv_guard_item();

drop trigger if exists inv_wires_guard on public.inv_wires;
create trigger inv_wires_guard before insert or update on public.inv_wires
for each row execute function public.inv_guard_wire();

drop trigger if exists inv_categories_guard on public.inv_categories;
create trigger inv_categories_guard before insert or update on public.inv_categories
for each row execute function public.inv_guard_category();

alter table public.inv_boards enable row level security;
alter table public.inv_characters enable row level security;
alter table public.inv_devices enable row level security;
alter table public.inv_join_requests enable row level security;
alter table public.inv_categories enable row level security;
alter table public.inv_items enable row level security;
alter table public.inv_wires enable row level security;

drop policy if exists "inv boards read by authorized campaign users" on public.inv_boards;
create policy "inv boards read by authorized campaign users"
  on public.inv_boards for select to authenticated
  using (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv boards created by campaign owner" on public.inv_boards;
create policy "inv boards created by campaign owner"
  on public.inv_boards for insert to authenticated
  with check (public.inv_is_campaign_master(campaign_id));
drop policy if exists "inv boards managed by campaign owner" on public.inv_boards;
create policy "inv boards managed by campaign owner"
  on public.inv_boards for update to authenticated
  using (public.inv_is_campaign_master(campaign_id))
  with check (public.inv_is_campaign_master(campaign_id));
drop policy if exists "inv boards deleted by campaign owner" on public.inv_boards;
create policy "inv boards deleted by campaign owner"
  on public.inv_boards for delete to authenticated
  using (public.inv_is_campaign_master(campaign_id));

drop policy if exists "inv characters visible to owner and linked players" on public.inv_characters;
create policy "inv characters visible to owner and linked players"
  on public.inv_characters for select to authenticated
  using (
    public.inv_is_campaign_master(campaign_id)
    or exists (
      select 1 from public.inv_devices d
      where d.character_id = id and d.user_id = auth.uid() and d.revoked_at is null
    )
  );

drop policy if exists "inv devices visible to owner and device owner" on public.inv_devices;
create policy "inv devices visible to owner and device owner"
  on public.inv_devices for select to authenticated
  using (public.inv_is_campaign_master(campaign_id) or user_id = auth.uid());

drop policy if exists "inv requests visible to owner and requester" on public.inv_join_requests;
create policy "inv requests visible to owner and requester"
  on public.inv_join_requests for select to authenticated
  using (public.inv_is_campaign_master(campaign_id) or requester_user_id = auth.uid());

drop policy if exists "inv categories visible to authorized campaign users" on public.inv_categories;
create policy "inv categories visible to authorized campaign users"
  on public.inv_categories for select to authenticated
  using (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv categories created by authorized campaign users" on public.inv_categories;
create policy "inv categories created by authorized campaign users"
  on public.inv_categories for insert to authenticated
  with check (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv categories managed by campaign owner" on public.inv_categories;
create policy "inv categories managed by campaign owner"
  on public.inv_categories for update to authenticated
  using (public.inv_is_campaign_master(campaign_id))
  with check (public.inv_is_campaign_master(campaign_id));
drop policy if exists "inv categories deleted by campaign owner" on public.inv_categories;
create policy "inv categories deleted by campaign owner"
  on public.inv_categories for delete to authenticated
  using (public.inv_is_campaign_master(campaign_id));

drop policy if exists "inv visible items are scoped to authorized campaign users" on public.inv_items;
create policy "inv visible items are scoped to authorized campaign users"
  on public.inv_items for select to authenticated
  using (
    public.inv_is_campaign_master(campaign_id)
    or (
      public.inv_is_campaign_member(campaign_id)
      and not hidden
      and (deleted_at is null or deleted_by_user_id = auth.uid())
      and exists (
        select 1 from public.inv_boards b
        where b.id = board_id and b.campaign_id = inv_items.campaign_id
          and public.inv_can_access_campaign(b.campaign_id)
      )
    )
  );
drop policy if exists "inv items created by authorized campaign users" on public.inv_items;
create policy "inv items created by authorized campaign users"
  on public.inv_items for insert to authenticated
  with check (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv items changed by authorized campaign users" on public.inv_items;
create policy "inv items changed by authorized campaign users"
  on public.inv_items for update to authenticated
  using (public.inv_can_access_campaign(campaign_id))
  with check (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv items hard deleted by campaign owner" on public.inv_items;
create policy "inv items hard deleted by campaign owner"
  on public.inv_items for delete to authenticated
  using (public.inv_is_campaign_master(campaign_id));

drop policy if exists "inv visible wires require visible endpoints" on public.inv_wires;
create policy "inv visible wires require visible endpoints"
  on public.inv_wires for select to authenticated
  using (
    public.inv_is_campaign_master(campaign_id)
    or (
      public.inv_is_campaign_member(campaign_id)
      and not hidden
      and (deleted_at is null or deleted_by_user_id = auth.uid())
      and exists (
        select 1 from public.inv_boards b
        where b.id = board_id and b.campaign_id = inv_wires.campaign_id
          and public.inv_can_access_campaign(b.campaign_id)
      )
      and exists (select 1 from public.inv_items i where i.id = source_item_id)
      and exists (select 1 from public.inv_items i where i.id = target_item_id)
    )
  );
drop policy if exists "inv wires created by authorized campaign users" on public.inv_wires;
create policy "inv wires created by authorized campaign users"
  on public.inv_wires for insert to authenticated
  with check (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv wires changed by authorized campaign users" on public.inv_wires;
create policy "inv wires changed by authorized campaign users"
  on public.inv_wires for update to authenticated
  using (public.inv_can_access_campaign(campaign_id))
  with check (public.inv_can_access_campaign(campaign_id));
drop policy if exists "inv wires hard deleted by campaign owner" on public.inv_wires;
create policy "inv wires hard deleted by campaign owner"
  on public.inv_wires for delete to authenticated
  using (public.inv_is_campaign_master(campaign_id));

revoke all on function public.inv_normalize_name(text) from public, anon;
revoke all on function public.inv_is_campaign_master(uuid) from public, anon;
revoke all on function public.inv_is_campaign_member(uuid) from public, anon;
revoke all on function public.inv_can_access_campaign(uuid) from public, anon;
revoke all on function public.inv_can_access_board(uuid) from public, anon;
revoke all on function public.inv_register_device(uuid, uuid, boolean) from public, anon;
revoke all on function public.inv_resolve_join_request(uuid, boolean) from public, anon;
revoke all on function public.inv_revoke_device(uuid) from public, anon;
revoke all on function public.inv_merge_category(uuid, uuid) from public, anon;
revoke all on function public.inv_guard_item() from public, anon;
revoke all on function public.inv_guard_wire() from public, anon;
revoke all on function public.inv_guard_category() from public, anon;
revoke all on function public.inv_guard_board_campaign() from public, anon;
grant execute on function public.inv_normalize_name(text) to authenticated;
grant execute on function public.inv_is_campaign_master(uuid) to authenticated;
grant execute on function public.inv_is_campaign_member(uuid) to authenticated;
grant execute on function public.inv_can_access_campaign(uuid) to authenticated;
grant execute on function public.inv_can_access_board(uuid) to authenticated;
grant execute on function public.inv_register_device(uuid, uuid, boolean) to authenticated;
grant execute on function public.inv_resolve_join_request(uuid, boolean) to authenticated;
grant execute on function public.inv_revoke_device(uuid) to authenticated;
grant execute on function public.inv_merge_category(uuid, uuid) to authenticated;
grant select, insert, update, delete on public.inv_boards to authenticated;
grant select on public.inv_characters, public.inv_devices, public.inv_join_requests to authenticated;
grant select, insert, update, delete on public.inv_categories to authenticated;
grant select, insert, update, delete on public.inv_items, public.inv_wires to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'investigation-images',
  'investigation-images',
  false,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.inv_try_uuid(p_value text)
returns uuid
language plpgsql
immutable
set search_path = public, pg_temp
as $$
begin
  return p_value::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

create or replace function public.inv_storage_path_access(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid := public.inv_try_uuid(split_part(p_name, '/', 1));
  v_board_id uuid := public.inv_try_uuid(split_part(p_name, '/', 2));
begin
  if v_campaign_id is null or v_board_id is null
    or public.inv_try_uuid(split_part(p_name, '/', 3)) is null
    or split_part(p_name, '/', 4) = ''
    or split_part(p_name, '/', 5) <> '' then
    return false;
  end if;
  return exists (
    select 1 from public.inv_boards b
    where b.id = v_board_id and b.campaign_id = v_campaign_id
      and public.inv_can_access_campaign(v_campaign_id)
      and (b.archived_at is null or public.inv_is_campaign_master(v_campaign_id))
  );
end;
$$;

create or replace function public.inv_storage_read_access(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign_id uuid := public.inv_try_uuid(split_part(p_name, '/', 1));
  v_board_id uuid := public.inv_try_uuid(split_part(p_name, '/', 2));
  v_item_id uuid := public.inv_try_uuid(split_part(p_name, '/', 3));
begin
  if v_campaign_id is null or v_board_id is null or v_item_id is null
    or split_part(p_name, '/', 4) = '' or split_part(p_name, '/', 5) <> '' then
    return false;
  end if;
  if public.inv_is_campaign_master(v_campaign_id) then
    return exists (
      select 1 from public.inv_boards b
      where b.id = v_board_id and b.campaign_id = v_campaign_id
    );
  end if;
  return exists (
    select 1
    from public.inv_items i
    where i.id = v_item_id
      and i.campaign_id = v_campaign_id
      and i.board_id = v_board_id
      and i.storage_path = p_name
      and not i.hidden
      and i.deleted_at is null
      and public.inv_is_campaign_member(v_campaign_id)
  );
end;
$$;

revoke all on function public.inv_try_uuid(text) from public, anon;
revoke all on function public.inv_storage_path_access(text) from public, anon;
revoke all on function public.inv_storage_read_access(text) from public, anon;
grant execute on function public.inv_storage_path_access(text) to authenticated;
grant execute on function public.inv_storage_read_access(text) to authenticated;

drop policy if exists "inv images read by authorized board users" on storage.objects;
create policy "inv images read by authorized board users"
  on storage.objects for select to authenticated
  using (bucket_id = 'investigation-images' and public.inv_storage_read_access(name));
drop policy if exists "inv images uploaded by authorized board users" on storage.objects;
create policy "inv images uploaded by authorized board users"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'investigation-images' and public.inv_storage_path_access(name));
drop policy if exists "inv images removed by owner or uploader" on storage.objects;
create policy "inv images removed by owner or uploader"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'investigation-images'
    and public.inv_storage_path_access(name)
    and (owner_id::text = auth.uid()::text or public.inv_is_campaign_master(public.inv_try_uuid(split_part(name, '/', 1))))
  );

create or replace function public.inv_realtime_topic_access(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_board_id uuid;
  v_campaign_id uuid;
begin
  if p_topic is null then
    return false;
  end if;
  if p_topic ~ '^inv-board:[0-9a-fA-F-]{36}$' then
    v_board_id := public.inv_try_uuid(split_part(p_topic, ':', 2));
    return v_board_id is not null and public.inv_can_access_board(v_board_id);
  end if;
  if p_topic ~ '^inv-access:[0-9a-fA-F-]{36}$' then
    v_campaign_id := public.inv_try_uuid(split_part(p_topic, ':', 2));
    return v_campaign_id is not null and (
      public.inv_is_campaign_master(v_campaign_id)
      or public.inv_is_campaign_member(v_campaign_id)
      or exists (
        select 1 from public.inv_join_requests r
        where r.campaign_id = v_campaign_id and r.requester_user_id = auth.uid()
      )
    );
  end if;
  return false;
end;
$$;

create or replace function public.inv_realtime_message_allowed(p_topic text, p_event text, p_payload jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_board_id uuid;
  v_item_id uuid;
begin
  if p_topic is null or p_topic !~ '^inv-board:[0-9a-fA-F-]{36}$'
    or p_payload is null or p_payload ->> 'user_id' <> auth.uid()::text then
    return false;
  end if;
  v_board_id := public.inv_try_uuid(split_part(p_topic, ':', 2));
  v_item_id := public.inv_try_uuid(p_payload ->> 'item_id');
  if v_board_id is null or v_item_id is null or not public.inv_can_access_board(v_board_id) then
    return false;
  end if;
  if p_event = 'item-moving' then
    if p_payload - array['user_id', 'item_id', 'x', 'y']::text[] <> '{}'::jsonb
      or jsonb_typeof(p_payload -> 'x') is distinct from 'number'
      or jsonb_typeof(p_payload -> 'y') is distinct from 'number' then
      return false;
    end if;
  elsif p_event = 'item-move-end' then
    if p_payload - array['user_id', 'item_id']::text[] <> '{}'::jsonb then
      return false;
    end if;
  else
    return false;
  end if;
  return exists (
    select 1 from public.inv_items i
    where i.id = v_item_id and i.board_id = v_board_id
      and not i.hidden and i.deleted_at is null
  );
end;
$$;
revoke all on function public.inv_realtime_topic_access(text) from public, anon;
revoke all on function public.inv_realtime_message_allowed(text, text, jsonb) from public, anon;
grant execute on function public.inv_realtime_topic_access(text) to authenticated;
grant execute on function public.inv_realtime_message_allowed(text, text, jsonb) to authenticated;

do $$
declare
  v_table text;
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "inv board realtime read" on realtime.messages;
    drop policy if exists "inv board realtime send" on realtime.messages;
    execute 'create policy "inv board realtime read" on realtime.messages for select to authenticated using (public.inv_realtime_topic_access(realtime.topic()))';
    execute 'create policy "inv board realtime send" on realtime.messages for insert to authenticated with check (public.inv_realtime_topic_access(realtime.topic()) and ((extension = ''presence'' and event = ''presence'') or public.inv_realtime_message_allowed(realtime.topic(), event, payload)))';
  end if;

  foreach v_table in array array['inv_boards', 'inv_categories', 'inv_items', 'inv_wires', 'inv_join_requests', 'inv_devices']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      begin
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      exception when duplicate_object or undefined_object then
        null;
      end;
    end if;
  end loop;
end;
$$;

commit;
