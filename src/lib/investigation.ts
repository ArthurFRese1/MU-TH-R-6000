import { supabase } from './supabase'

export type InvestigationBoard = {
  id: string
  campaign_id: string
  title: string
  description: string
  created_at: string
  updated_at: string
  archived_at: string | null
}

export type InvestigationCategory = {
  id: string
  campaign_id: string
  name: string
  color: string
  created_at: string
}

export type InvestigationItemKind = 'note' | 'document' | 'image' | 'quote' | 'lead' | 'person'

export type InvestigationItem = {
  id: string
  campaign_id: string
  board_id: string
  item_kind: InvestigationItemKind
  title: string
  content: string
  tags: string[]
  storage_path: string | null
  x: number
  y: number
  width: number
  height: number
  hidden: boolean
  deleted_at: string | null
  deleted_by_user_id: string | null
  author_role: 'master' | 'player'
  author_user_id: string
  created_at: string
  updated_at: string
}

export type InvestigationWire = {
  id: string
  campaign_id: string
  board_id: string
  source_item_id: string
  target_item_id: string
  category_id: string | null
  label: string
  offset: number
  hidden: boolean
  deleted_at: string | null
  deleted_by_user_id: string | null
  author_role: 'master' | 'player'
  author_user_id: string
  created_at: string
  updated_at: string
}

export type InvestigationJoinRequest = {
  id: string
  campaign_id: string
  requester_member_id: string
  requested_name: string
  created_at: string
}

export type InvestigationDevice = {
  id: string
  campaign_id: string
  character_id: string
  member_id: string
  user_id: string
  connected_at: string
  revoked_at: string | null
  character_name: string
  player_name: string
  is_blocked: boolean
}

export type InvestigationAccess =
  | { status: 'active'; characterId: string; characterName: string }
  | { status: 'pending'; requestId: string; characterName: string }
  | { status: 'denied'; requestId: string; characterName: string }

function client() {
  if (!supabase) throw new Error('Supabase não está configurado neste ambiente.')
  return supabase
}

export async function registerInvestigationMember(campaignId: string, memberId: string, retry = false): Promise<InvestigationAccess> {
  const { data, error } = await client().rpc('inv_register_device', {
    p_campaign_id: campaignId,
    p_member_id: memberId,
    p_retry: retry,
  })
  if (error) throw error
  const result = Array.isArray(data) ? data[0] : data
  if (!result || !['active', 'pending', 'denied'].includes(result.status)) {
    throw new Error('O computador de investigação retornou uma resposta inválida.')
  }
  if (result.status === 'active' && typeof result.character_id === 'string') {
    return { status: 'active', characterId: result.character_id, characterName: result.character_name }
  }
  if (result.status === 'pending' && typeof result.request_id === 'string') {
    return { status: 'pending', requestId: result.request_id, characterName: result.character_name }
  }
  if (result.status === 'denied' && typeof result.request_id === 'string') {
    return { status: 'denied', requestId: result.request_id, characterName: result.character_name }
  }
  throw new Error('O computador de investigação retornou uma resposta incompleta.')
}

export async function getInvestigationBoards(campaignId: string, includeArchived = false): Promise<InvestigationBoard[]> {
  let query = client().from('inv_boards')
    .select('id,campaign_id,title,description,created_at,updated_at,archived_at')
    .eq('campaign_id', campaignId)
  if (!includeArchived) query = query.is('archived_at', null)
  const { data, error } = await query.order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as InvestigationBoard[]
}

export async function createInvestigationBoard(campaignId: string, title: string): Promise<InvestigationBoard> {
  const { data, error } = await client().from('inv_boards')
    .insert({ campaign_id: campaignId, title: title.trim() })
    .select('id,campaign_id,title,description,created_at,updated_at,archived_at')
    .single()
  if (error) throw error
  return data as InvestigationBoard
}

export async function updateInvestigationBoard(
  boardId: string,
  patch: Partial<Pick<InvestigationBoard, 'title' | 'description' | 'archived_at'>>,
): Promise<void> {
  const { error } = await client().from('inv_boards').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', boardId)
  if (error) throw error
}

export async function deleteInvestigationBoard(boardId: string): Promise<void> {
  const db = client()
  const { data: images, error: listError } = await db.from('inv_items')
    .select('storage_path').eq('board_id', boardId).not('storage_path', 'is', null)
  if (listError) throw listError
  const paths = (images ?? []).map((image) => image.storage_path).filter((path): path is string => typeof path === 'string')
  for (let offset = 0; offset < paths.length; offset += 100) {
    const { error } = await db.storage.from('investigation-images').remove(paths.slice(offset, offset + 100))
    if (error) throw new Error(`Não foi possível remover as imagens privadas do mural. ${error.message}`)
  }
  const { error } = await db.from('inv_boards').delete().eq('id', boardId)
  if (error) throw error
}

export async function getInvestigationContent(boardId: string, campaignId: string): Promise<{
  categories: InvestigationCategory[]
  items: InvestigationItem[]
  wires: InvestigationWire[]
}> {
  const db = client()
  const [categoriesResult, itemsResult, wiresResult] = await Promise.all([
    db.from('inv_categories').select('id,campaign_id,name,color,created_at').eq('campaign_id', campaignId).order('created_at'),
    db.from('inv_items').select('*').eq('board_id', boardId).order('created_at'),
    db.from('inv_wires').select('*').eq('board_id', boardId).order('created_at'),
  ])
  if (categoriesResult.error) throw categoriesResult.error
  if (itemsResult.error) throw itemsResult.error
  if (wiresResult.error) throw wiresResult.error
  return {
    categories: (categoriesResult.data ?? []) as InvestigationCategory[],
    items: (itemsResult.data ?? []) as InvestigationItem[],
    wires: (wiresResult.data ?? []) as InvestigationWire[],
  }
}

export async function getInvestigationJoinRequests(campaignId: string): Promise<InvestigationJoinRequest[]> {
  const { data, error } = await client().from('inv_join_requests')
    .select('id,campaign_id,requester_member_id,requested_name,created_at')
    .eq('campaign_id', campaignId).eq('status', 'pending').order('created_at')
  if (error) throw error
  return (data ?? []) as InvestigationJoinRequest[]
}

export async function getInvestigationDevices(campaignId: string): Promise<InvestigationDevice[]> {
  const { data, error } = await client().from('inv_devices')
    .select('id,campaign_id,character_id,member_id,user_id,connected_at,revoked_at,inv_characters!inner(display_name),campaign_members!inner(player_name,is_blocked)')
    .eq('campaign_id', campaignId).is('revoked_at', null).order('connected_at')
  if (error) throw error
  return (data ?? []).map((row) => {
    const record = row as unknown as {
      id: string
      campaign_id: string
      character_id: string
      member_id: string
      user_id: string
      connected_at: string
      revoked_at: string | null
      inv_characters: { display_name: string }
      campaign_members: { player_name: string; is_blocked: boolean }
    }
    return {
      id: record.id,
      campaign_id: record.campaign_id,
      character_id: record.character_id,
      member_id: record.member_id,
      user_id: record.user_id,
      connected_at: record.connected_at,
      revoked_at: record.revoked_at,
      character_name: record.inv_characters.display_name,
      player_name: record.campaign_members.player_name,
      is_blocked: record.campaign_members.is_blocked,
    }
  })
}

export async function approveInvestigationRequest(requestId: string): Promise<void> {
  const { error } = await client().rpc('inv_resolve_join_request', { p_request_id: requestId, p_approve: true })
  if (error) throw error
}

export async function denyInvestigationRequest(requestId: string): Promise<void> {
  const { error } = await client().rpc('inv_resolve_join_request', { p_request_id: requestId, p_approve: false })
  if (error) throw error
}

export async function revokeInvestigationDevice(deviceId: string): Promise<void> {
  const { error } = await client().rpc('inv_revoke_device', { p_device_id: deviceId })
  if (error) throw error
}

export async function createInvestigationCategory(input: {
  campaignId: string
  name: string
  color: string
}): Promise<InvestigationCategory> {
  const { data, error } = await client().from('inv_categories')
    .insert({ campaign_id: input.campaignId, name: input.name.trim(), color: input.color })
    .select('id,campaign_id,name,color,created_at').single()
  if (error) throw error
  return data as InvestigationCategory
}

export async function updateInvestigationCategory(
  categoryId: string,
  patch: Pick<InvestigationCategory, 'name' | 'color'>,
): Promise<void> {
  const { error } = await client().from('inv_categories').update({ name: patch.name.trim(), color: patch.color }).eq('id', categoryId)
  if (error) throw error
}

export async function mergeInvestigationCategory(categoryId: string, targetCategoryId: string | null): Promise<void> {
  const { error } = await client().rpc('inv_merge_category', {
    p_category_id: categoryId,
    p_target_category_id: targetCategoryId,
  })
  if (error) throw error
}

export async function createInvestigationItem(input: {
  id?: string
  campaign_id: string
  board_id: string
  item_kind: InvestigationItemKind
  title: string
  content: string
  tags?: string[]
  storage_path?: string | null
  x: number
  y: number
  width: number
  height: number
}): Promise<InvestigationItem> {
  const { data, error } = await client().from('inv_items').insert(input).select('*').single()
  if (error) throw error
  return data as InvestigationItem
}

export async function updateInvestigationItem(
  id: string,
  patch: Partial<Pick<InvestigationItem, 'title' | 'content' | 'tags' | 'x' | 'y' | 'width' | 'height' | 'hidden' | 'deleted_at'>>,
): Promise<void> {
  const { error } = await client().from('inv_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}

export async function createInvestigationWire(input: {
  campaign_id: string
  board_id: string
  source_item_id: string
  target_item_id: string
  category_id: string | null
  label: string
}): Promise<InvestigationWire> {
  const { data, error } = await client().from('inv_wires').insert(input).select('*').single()
  if (error) throw error
  return data as InvestigationWire
}

export async function updateInvestigationWire(
  id: string,
  patch: Partial<Pick<InvestigationWire, 'source_item_id' | 'target_item_id' | 'category_id' | 'label' | 'offset' | 'hidden' | 'deleted_at'>>,
): Promise<void> {
  const { error } = await client().from('inv_wires').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}

export async function uploadInvestigationImage(path: string, blob: Blob): Promise<void> {
  const { error } = await client().storage.from('investigation-images').upload(path, blob, {
    contentType: blob.type,
    upsert: false,
    cacheControl: '3600',
  })
  if (error) throw error
}

export async function removeInvestigationImage(path: string): Promise<void> {
  const { error } = await client().storage.from('investigation-images').remove([path])
  if (error) throw error
}

export async function getInvestigationImageUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  const { data, error } = await client().storage.from('investigation-images').createSignedUrls(paths, 3600)
  if (error) throw error
  const urls: Record<string, string> = {}
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) urls[entry.path] = entry.signedUrl
  }
  return urls
}
