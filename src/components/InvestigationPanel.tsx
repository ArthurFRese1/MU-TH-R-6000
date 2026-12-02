import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, PointerEvent as ReactPointerEvent, WheelEvent } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import kraftTexture from '../../Imagens/fundo-investigação.jpg'
import {
  approveInvestigationRequest,
  createInvestigationBoard,
  createInvestigationCategory,
  createInvestigationItem,
  createInvestigationWire,
  deleteInvestigationBoard,
  denyInvestigationRequest,
  getInvestigationBoards,
  getInvestigationContent,
  getInvestigationDevices,
  getInvestigationImageUrls,
  getInvestigationJoinRequests,
  mergeInvestigationCategory,
  registerInvestigationMember,
  removeInvestigationImage,
  revokeInvestigationDevice,
  updateInvestigationBoard,
  updateInvestigationCategory,
  updateInvestigationItem,
  updateInvestigationWire,
  uploadInvestigationImage,
  type InvestigationAccess,
  type InvestigationBoard,
  type InvestigationCategory,
  type InvestigationDevice,
  type InvestigationItem,
  type InvestigationItemKind,
  type InvestigationJoinRequest,
  type InvestigationWire,
} from '../lib/investigation'
import { parseInvestigationExport } from '../lib/investigation-format'
import type { InvestigationExport } from '../lib/investigation-format'
import { supabase } from '../lib/supabase'
import './InvestigationPanel.css'

type Props = {
  campaignId: string
  campaignName: string
  memberId: string | null
  userId: string
  identityName: string
  isMaster: boolean
}

type XY = { x: number; y: number }
type Size = { width: number; height: number }
type RemotePosition = { x: number; y: number; updatedAt: number }
type PresencePayload = { user_id: string; member_id: string | null; character_name: string; identity_name: string }
type UndoState =
  | { kind: 'move'; before: Array<Pick<InvestigationItem, 'id' | 'x' | 'y' | 'width' | 'height'>> }
  | { kind: 'item-delete'; ids: string[] }
  | { kind: 'wire-delete'; id: string }
  | { kind: 'wire-offset'; id: string; offset: number }

type Gesture =
  | { type: 'pan'; pointerId: number; start: XY; origin: XY }
  | { type: 'move'; pointerId: number; start: XY; before: Array<Pick<InvestigationItem, 'id' | 'x' | 'y' | 'width' | 'height'>> }
  | { type: 'resize'; pointerId: number; start: XY; before: Pick<InvestigationItem, 'id' | 'x' | 'y' | 'width' | 'height' > }
  | { type: 'wire-label'; pointerId: number; start: XY; before: Pick<InvestigationWire, 'id' | 'offset'> }

type Pinch = { distance: number; zoom: number; center: XY; worldCenter: XY }

const ITEM_KINDS: Array<{ value: InvestigationItemKind; label: string }> = [
  { value: 'note', label: 'NOTA' },
  { value: 'document', label: 'DOCUMENTO' },
  { value: 'quote', label: 'CITAÇÃO' },
  { value: 'lead', label: 'PISTA' },
  { value: 'person', label: 'PESSOA' },
]
const CATEGORY_COLORS = ['#a94442', '#c67d32', '#b49a36', '#5c7f54', '#536c86', '#765c84', '#76604d', '#777777']

function messageFor(error: unknown): string {
  console.error('[investigação.sys]', error)
  const record = error as { code?: string; message?: string }
  if (record?.code === '42501') return 'Acesso negado pelo Supabase. Confira a migration investigacao.sql e a participação ativa nesta campanha.'
  if (record?.code === '23505') return 'Já existe um registro com esse nome. Escolha outro nome e tente novamente.'
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return 'Sem conexão com o Supabase. Verifique a internet e tente novamente.'
  if (typeof record?.message === 'string' && record.message.length < 240) return record.message
  return 'Não foi possível concluir a operação de investigação. Tente novamente.'
}

function id(): string {
  return crypto.randomUUID()
}

function limit(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function distance(a: XY, b: XY): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function wrapText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number): number {
  const words = text.split(/\s+/).filter(Boolean)
  let line = ''
  let lines = 0
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (context.measureText(candidate).width > maxWidth && line) {
      context.fillText(line, x, y + lines * lineHeight)
      line = word
      lines += 1
      if (lines >= maxLines) return y + lines * lineHeight
    } else {
      line = candidate
    }
  }
  if (line && lines < maxLines) {
    context.fillText(line, x, y + lines * lineHeight)
    lines += 1
  }
  return y + lines * lineHeight
}

async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Selecione um arquivo de imagem.')
  const bitmap = await createImageBitmap(file)
  const ratio = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('O navegador não conseguiu preparar a imagem.')
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const type = canvas.toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.84))
  if (!blob) throw new Error('Não foi possível comprimir a imagem.')
  return blob
}

export default function InvestigationPanel({
  campaignId,
  campaignName,
  memberId,
  userId,
  identityName,
  isMaster,
}: Props) {
  const [access, setAccess] = useState<InvestigationAccess | { status: 'active'; characterId: ''; characterName: 'MESTRE' } | null>(null)
  const [boards, setBoards] = useState<InvestigationBoard[]>([])
  const [boardId, setBoardId] = useState('')
  const [categories, setCategories] = useState<InvestigationCategory[]>([])
  const [items, setItems] = useState<InvestigationItem[]>([])
  const [wires, setWires] = useState<InvestigationWire[]>([])
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})
  const [requests, setRequests] = useState<InvestigationJoinRequest[]>([])
  const [devices, setDevices] = useState<InvestigationDevice[]>([])
  const [onlineMembers, setOnlineMembers] = useState<Set<string>>(new Set())
  const [remotePositions, setRemotePositions] = useState<Record<string, RemotePosition>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting')
  const [newBoardTitle, setNewBoardTitle] = useState('')
  const [boardTitleDraft, setBoardTitleDraft] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedWireId, setSelectedWireId] = useState('')
  const [itemTitleDraft, setItemTitleDraft] = useState('')
  const [itemContentDraft, setItemContentDraft] = useState('')
  const [itemTagsDraft, setItemTagsDraft] = useState('')
  const [wireLabelDraft, setWireLabelDraft] = useState('')
  const [wireCategoryDraft, setWireCategoryDraft] = useState('')
  const [wireOffsetDraft, setWireOffsetDraft] = useState(0)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryColor, setNewCategoryColor] = useState(CATEGORY_COLORS[0])
  const [editingCategoryId, setEditingCategoryId] = useState('')
  const [editingCategoryName, setEditingCategoryName] = useState('')
  const [editingCategoryColor, setEditingCategoryColor] = useState(CATEGORY_COLORS[0])
  const [mergeCategoryId, setMergeCategoryId] = useState('')
  const [mergeCategoryTarget, setMergeCategoryTarget] = useState('')
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [panMode, setPanMode] = useState(false)
  const [zoom, setZoom] = useState(0.55)
  const [pan, setPan] = useState<XY>({ x: 0, y: 0 })
  const [wireMode, setWireMode] = useState(false)
  const [wireSource, setWireSource] = useState('')
  const [wireCursor, setWireCursor] = useState<XY | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  const [undoState, setUndoState] = useState<UndoState | null>(null)
  const [importing, setImporting] = useState(false)
  const [stageSize, setStageSize] = useState<Size>({ width: 1, height: 1 })
  const stageRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const accessChannelRef = useRef<RealtimeChannel | null>(null)
  const blobUrlsRef = useRef<Set<string>>(new Set())
  const imageLoadingRef = useRef<Set<string>>(new Set())
  const gestureRef = useRef<Gesture | null>(null)
  const pointersRef = useRef<Map<number, XY>>(new Map())
  const pinchRef = useRef<Pinch | null>(null)
  const panModeRef = useRef(false)
  const boardIdRef = useRef('')
  const selectedIdsRef = useRef<string[]>([])
  const itemsRef = useRef<InvestigationItem[]>([])
  const refreshTimerRef = useRef<number | null>(null)
  const contentRequestRef = useRef(0)
  const broadcastAtRef = useRef(0)

  const currentBoard = boards.find((board) => board.id === boardId) ?? null
  const selectedItem = items.find((item) => selectedIds.includes(item.id)) ?? null
  const selectedWire = wires.find((wire) => wire.id === selectedWireId) ?? null
  const mayEditSelectedItem = Boolean(selectedItem && !currentBoard?.archived_at && (
    isMaster || selectedItem.author_role === 'player' || (selectedItem.author_role === 'master' && !selectedItem.deleted_at && !selectedItem.hidden)
  ))
  const mayEditSelectedWire = Boolean(selectedWire && !currentBoard?.archived_at && (isMaster || selectedWire.author_role === 'player'))
  const canAccessBoard = Boolean(access?.status === 'active' && currentBoard)

  useEffect(() => { panModeRef.current = panMode }, [panMode])
  useEffect(() => { boardIdRef.current = boardId }, [boardId])
  useEffect(() => { selectedIdsRef.current = selectedIds }, [selectedIds])
  useEffect(() => { itemsRef.current = items }, [items])
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const updateSize = () => {
      const next = { width: Math.max(1, stage.clientWidth), height: Math.max(1, stage.clientHeight) }
      setStageSize((current) => current.width === next.width && current.height === next.height ? current : next)
    }
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize)
      const frame = window.requestAnimationFrame(updateSize)
      return () => {
        window.removeEventListener('resize', updateSize)
        window.cancelAnimationFrame(frame)
      }
    }
    const observer = new ResizeObserver(updateSize)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [currentBoard?.id])

  const announceError = useCallback((reason: unknown) => {
    setError(messageFor(reason))
  }, [])

  const refreshAccess = useCallback(async (retry = false) => {
    if (isMaster) {
      setAccess({ status: 'active', characterId: '', characterName: 'MESTRE' })
      setLoading(false)
      return
    }
    if (!memberId) {
      setAccess(null)
      setError('Esta campanha não tem uma participação ativa para esta identidade.')
      setLoading(false)
      return
    }
    try {
      const result = await registerInvestigationMember(campaignId, memberId, retry)
      setAccess(result)
      if (result.status !== 'active') {
        setBoards([])
        setBoardId('')
        boardIdRef.current = ''
        setCategories([])
        setItems([])
        itemsRef.current = []
        setWires([])
        setImageUrls({})
      }
      setError('')
    } catch (reason) {
      announceError(reason)
    } finally {
      setLoading(false)
    }
  }, [announceError, campaignId, isMaster, memberId])

  const refreshBoards = useCallback(async () => {
    try {
      const result = await getInvestigationBoards(campaignId, isMaster)
      setBoards(result)
      const currentBoardId = boardIdRef.current
      const nextBoard = result.find((board) => board.id === currentBoardId)
      const nextBoardId = nextBoard?.id ?? ''
      boardIdRef.current = nextBoardId
      setBoardId(nextBoardId)
      if (currentBoardId !== nextBoardId) setBoardTitleDraft(nextBoard?.title ?? '')
    } catch (reason) {
      announceError(reason)
    }
  }, [announceError, campaignId, isMaster])

  const refreshContent = useCallback(async (targetBoardId = boardIdRef.current) => {
    if (!targetBoardId) {
      setCategories([])
      setItems([])
      setWires([])
      setImageUrls({})
      return
    }
    const requestId = ++contentRequestRef.current
    try {
      const content = await getInvestigationContent(targetBoardId, campaignId)
      if (requestId !== contentRequestRef.current || targetBoardId !== boardIdRef.current) return
      itemsRef.current = content.items
      setCategories(content.categories)
      setItems(content.items)
      setWires(content.wires)
    } catch (reason) {
      announceError(reason)
    }
  }, [announceError, campaignId])

  const refreshRoster = useCallback(async () => {
    if (!isMaster) return
    try {
      const [nextRequests, nextDevices] = await Promise.all([
        getInvestigationJoinRequests(campaignId),
        getInvestigationDevices(campaignId),
      ])
      setRequests(nextRequests)
      setDevices(nextDevices)
    } catch (reason) {
      announceError(reason)
    }
  }, [announceError, campaignId, isMaster])

  useEffect(() => {
    void refreshAccess()
  }, [refreshAccess])

  useEffect(() => {
    if (access?.status === 'active') void refreshBoards()
  }, [access?.status, refreshBoards])

  useEffect(() => {
    if (isMaster && access?.status === 'active') void refreshRoster()
  }, [access?.status, isMaster, refreshRoster])

  useEffect(() => {
    const db = supabase
    if (!db || (!isMaster && !memberId)) return
    let active = true
    const channel = db.channel(`inv-access:${campaignId}`, { config: { private: true } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_join_requests', filter: `campaign_id=eq.${campaignId}` }, () => {
        if (isMaster) void refreshRoster()
        else void refreshAccess()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_devices', filter: `campaign_id=eq.${campaignId}` }, () => {
        if (isMaster) void refreshRoster()
        else void refreshAccess()
      })
    accessChannelRef.current = channel
    channel.subscribe((status) => {
      if (!active) return
      if (status === 'SUBSCRIBED') setRealtimeStatus('connected')
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setRealtimeStatus('disconnected')
    })
    return () => {
      active = false
      accessChannelRef.current = null
      void db.removeChannel(channel)
    }
  }, [access?.status, campaignId, isMaster, memberId, refreshAccess, refreshRoster])

  useEffect(() => {
    if (!boardId || !canAccessBoard) {
      return
    }
    void refreshContent(boardId)
  }, [boardId, canAccessBoard, refreshContent])

  useEffect(() => {
    const stage = stageRef.current
    const pointerState = pointersRef.current
    const db = supabase
    if (!boardId || !canAccessBoard || !db) return
    let active = true
    let refreshTimer: number | null = null
    const channel = db.channel(`inv-board:${boardId}`, {
      config: {
        private: true,
        presence: { key: memberId ?? userId },
        broadcast: { self: false },
      },
    })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_items', filter: `board_id=eq.${boardId}` }, () => {
        if (refreshTimer !== null) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => void refreshContent(boardId), 80)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_wires', filter: `board_id=eq.${boardId}` }, () => {
        if (refreshTimer !== null) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => void refreshContent(boardId), 80)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_categories', filter: `campaign_id=eq.${campaignId}` }, () => {
        if (refreshTimer !== null) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => void refreshContent(boardId), 80)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inv_boards', filter: `id=eq.${boardId}` }, () => void refreshBoards())
      .on('broadcast', { event: 'item-moving' }, ({ payload }) => {
        if (!payload || payload.user_id === userId || typeof payload.item_id !== 'string'
          || typeof payload.x !== 'number' || typeof payload.y !== 'number') return
        setRemotePositions((current) => ({ ...current, [payload.item_id as string]: { x: payload.x as number, y: payload.y as number, updatedAt: Date.now() } }))
      })
      .on('broadcast', { event: 'item-move-end' }, ({ payload }) => {
        if (typeof payload?.item_id === 'string') {
          setRemotePositions((current) => {
            const next = { ...current }
            delete next[payload.item_id as string]
            return next
          })
        }
      })
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresencePayload>()
        const memberIds = new Set<string>()
        for (const entries of Object.values(state)) {
          for (const entry of entries) if (entry.member_id) memberIds.add(entry.member_id)
        }
        setOnlineMembers(memberIds)
      })
    channelRef.current = channel
    channel.subscribe(async (status) => {
      if (!active) return
      if (status === 'SUBSCRIBED') {
        setRealtimeStatus('connected')
        await channel.track({
          user_id: userId,
          member_id: memberId,
          character_name: access?.characterName ?? (isMaster ? 'MESTRE' : identityName),
          identity_name: identityName,
        } satisfies PresencePayload)
        void refreshContent(boardId)
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setRealtimeStatus('disconnected')
      }
    })
    return () => {
      active = false
      if (refreshTimer !== null) window.clearTimeout(refreshTimer)
      channelRef.current = null
      setOnlineMembers(new Set())
      if (stage && pointerState.size) pointerState.clear()
      void db.removeChannel(channel)
    }
  }, [access?.characterName, boardId, campaignId, canAccessBoard, identityName, isMaster, memberId, refreshBoards, refreshContent, userId])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      const isEditing = target?.matches('input, textarea, select, [contenteditable="true"]')
      if (event.key === 'Shift' && !event.repeat && !isEditing) {
        panModeRef.current = !panModeRef.current
        setPanMode(panModeRef.current)
      }
      if (isEditing) return
      if (event.key === 'Escape') {
        if (sidebarOpen) {
          setSidebarOpen(false)
          return
        }
        setWireMode(false)
        setWireSource('')
        setSelectedWireId('')
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        void undoLastAction()
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && (selectedIdsRef.current.length || selectedWireId)) {
        event.preventDefault()
        void deleteSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemotePositions((current) => {
        const next = Object.fromEntries(Object.entries(current).filter(([, position]) => Date.now() - position.updatedAt < 3000))
        return Object.keys(next).length === Object.keys(current).length ? current : next
      })
    }, 3500)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => () => {
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current)
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url)
    blobUrlsRef.current.clear()
  }, [])

  const activeItems = useMemo(() => items.filter((item) => {
    if (showTrash) return Boolean(item.deleted_at)
    if (item.deleted_at) return false
    return showHidden || !item.hidden
  }), [items, showHidden, showTrash])

  const activeWires = useMemo(() => wires.filter((wire) => {
    if (showTrash) return Boolean(wire.deleted_at)
    if (wire.deleted_at) return false
    return showHidden || !wire.hidden
  }), [showHidden, showTrash, wires])

  const itemIndex = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const categoryIndex = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories])
  const matchingItem = useCallback((item: InvestigationItem) => {
    const term = search.trim().toLocaleLowerCase('pt-BR')
    const kindMatches = kindFilter === 'all' || item.item_kind === kindFilter
    const termMatches = !term || [item.title, item.content, ...item.tags].some((value) => value.toLocaleLowerCase('pt-BR').includes(term))
    return kindMatches && termMatches
  }, [kindFilter, search])

  function showMessage(text: string) {
    setNotice(text)
    window.setTimeout(() => setNotice((current) => current === text ? '' : current), 4500)
  }

  function setSelected(next: string[], wire = '', selectedOverride?: InvestigationItem) {
    selectedIdsRef.current = next
    setSelectedIds(next)
    setSelectedWireId(wire)
    if (next.length === 1) {
      const selected = selectedOverride ?? itemsRef.current.find((item) => item.id === next[0])
      if (selected) {
        setItemTitleDraft(selected.title)
        setItemContentDraft(selected.content)
        setItemTagsDraft(selected.tags.join(', '))
      }
    }
  }

  function stagePoint(event: ReactPointerEvent | WheelEvent): XY {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function worldPoint(point: XY): XY {
    return { x: (point.x - pan.x) / zoom, y: (point.y - pan.y) / zoom }
  }

  function startPointerCapture(event: ReactPointerEvent) {
    capturePointer(event.pointerId)
  }

  function capturePointer(pointerId: number) {
    try {
      stageRef.current?.setPointerCapture(pointerId)
    } catch (reason) {
      console.warn('[investigação.sys] Pointer capture indisponível.', reason)
    }
  }

  function handleStagePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const screen = stagePoint(event)
    pointersRef.current.set(event.pointerId, screen)
    if (pointersRef.current.size >= 2) {
      for (const pointerId of pointersRef.current.keys()) capturePointer(pointerId)
      const points = [...pointersRef.current.values()]
      const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }
      pinchRef.current = {
        distance: Math.max(1, distance(points[0], points[1])),
        zoom,
        center,
        worldCenter: worldPoint(center),
      }
      gestureRef.current = null
      return
    }
    if (wireMode) {
      const onItem = (event.target as Element).closest('.inv-item')
      if (panModeRef.current && !onItem) {
        startPointerCapture(event)
        gestureRef.current = { type: 'pan', pointerId: event.pointerId, start: screen, origin: pan }
      }
      return
    }
    startPointerCapture(event)
    if ((event.target as HTMLElement).closest('.inv-item, .inv-resize-handle, .inv-pin')) return
    gestureRef.current = { type: 'pan', pointerId: event.pointerId, start: screen, origin: pan }
  }

  function handleItemPointerDown(event: ReactPointerEvent<HTMLElement>, item: InvestigationItem) {
    if (showTrash || item.deleted_at || (item.hidden && !isMaster)) return
    if (wireMode && event.pointerType === 'touch') return
    event.stopPropagation()
    if (wireMode) return
    if (panModeRef.current) {
      startPointerCapture(event)
      const point = stagePoint(event)
      gestureRef.current = { type: 'pan', pointerId: event.pointerId, start: point, origin: pan }
      return
    }
    const currentSelection = selectedIdsRef.current
    const nextSelection = event.ctrlKey || event.metaKey
      ? currentSelection.includes(item.id) ? currentSelection.filter((itemId) => itemId !== item.id) : [...currentSelection, item.id]
      : currentSelection.includes(item.id) ? currentSelection : [item.id]
    setSelected(nextSelection)
    if (panModeRef.current || !nextSelection.includes(item.id)) return
    startPointerCapture(event)
    const point = stagePoint(event)
    const selectedItems = itemsRef.current.filter((entry) => nextSelection.includes(entry.id) && !entry.deleted_at)
    gestureRef.current = {
      type: 'move',
      pointerId: event.pointerId,
      start: point,
      before: selectedItems.map(({ id: itemId, x, y, width, height }) => ({ id: itemId, x, y, width, height })),
    }
  }

  function handleResizePointerDown(event: ReactPointerEvent<HTMLButtonElement>, item: InvestigationItem) {
    if (wireMode && event.pointerType === 'touch') return
    event.stopPropagation()
    startPointerCapture(event)
    gestureRef.current = {
      type: 'resize',
      pointerId: event.pointerId,
      start: stagePoint(event),
      before: { id: item.id, x: item.x, y: item.y, width: item.width, height: item.height },
    }
  }

  function handleWireLabelPointerDown(event: ReactPointerEvent<SVGTextElement>, wire: InvestigationWire) {
    if (wireMode && event.pointerType === 'touch') return
    if (currentBoard?.archived_at || (!isMaster && wire.author_role !== 'player')) return
    event.stopPropagation()
    startPointerCapture(event)
    gestureRef.current = {
      type: 'wire-label',
      pointerId: event.pointerId,
      start: stagePoint(event),
      before: { id: wire.id, offset: wire.offset },
    }
  }

  function toggleWireMode() {
    const enabled = !wireMode
    setWireMode(enabled)
    if (enabled && !wireCategoryDraft) setWireCategoryDraft(categories[0]?.id ?? '')
    setWireSource('')
  }

  function handleStagePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const screen = stagePoint(event)
    if (wireMode) setWireCursor(worldPoint(screen))
    if (pointersRef.current.has(event.pointerId)) pointersRef.current.set(event.pointerId, screen)
    if (pinchRef.current && pointersRef.current.size >= 2) {
      const points = [...pointersRef.current.values()]
      const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }
      const nextZoom = limit(pinchRef.current.zoom * distance(points[0], points[1]) / pinchRef.current.distance, 0.3, 1.5)
      setZoom(nextZoom)
      setPan({
        x: center.x - pinchRef.current.worldCenter.x * nextZoom,
        y: center.y - pinchRef.current.worldCenter.y * nextZoom,
      })
      return
    }
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    if (gesture.type === 'pan') {
      setPan({
        x: gesture.origin.x + screen.x - gesture.start.x,
        y: gesture.origin.y + screen.y - gesture.start.y,
      })
      return
    }
    const delta = { x: (screen.x - gesture.start.x) / zoom, y: (screen.y - gesture.start.y) / zoom }
    if (gesture.type === 'wire-label') {
      const wire = wires.find((entry) => entry.id === gesture.before.id)
      const source = wire ? itemIndex.get(wire.source_item_id) : null
      const target = wire ? itemIndex.get(wire.target_item_id) : null
      if (!wire || !source || !target) return
      const dx = target.x + target.width / 2 - source.x - source.width / 2
      const dy = target.y - source.y
      const length = Math.max(1, Math.hypot(dx, dy))
      const offset = limit(gesture.before.offset + delta.x * (-dy / length) + delta.y * (dx / length), -300, 300)
      setWires((current) => current.map((entry) => entry.id === wire.id ? { ...entry, offset } : entry))
      setWireOffsetDraft(offset)
      return
    }
    if (gesture.type === 'move') {
      const nextPositions = new Map(gesture.before.map((entry) => [entry.id, entry]))
      const next = itemsRef.current.map((item) => {
        const origin = nextPositions.get(item.id)
        if (!origin) return item
        const position = {
          x: origin.x + delta.x,
          y: origin.y + delta.y,
        }
        const remote = channelRef.current
        const now = Date.now()
        if (remote && now - broadcastAtRef.current > 75) {
          broadcastAtRef.current = now
          void remote.send({ type: 'broadcast', event: 'item-moving', payload: { user_id: userId, item_id: item.id, ...position } })
        }
        return { ...item, ...position }
      })
      itemsRef.current = next
      setItems(next)
      return
    }
    const origin = gesture.before
    const item = itemsRef.current.find((entry) => entry.id === origin.id)
    if (!item) return
    let width = limit(origin.width + delta.x, 120, 1000)
    let height = limit(origin.height + delta.y, 100, 700)
    if (item.item_kind === 'image') {
      const ratio = origin.width / origin.height
      if (Math.abs(delta.x) > Math.abs(delta.y)) height = limit(width / ratio, 100, 700)
      else width = limit(height * ratio, 120, 1000)
    }
    const next = itemsRef.current.map((entry) => entry.id === item.id ? { ...entry, width, height } : entry)
    itemsRef.current = next
    setItems(next)
  }

  async function handleStagePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) pinchRef.current = null
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null
    if (gesture.type === 'pan') return
    try {
      setBusy(true)
      if (gesture.type === 'move') {
        const moved = itemsRef.current.filter((item) => gesture.before.some((before) => before.id === item.id))
        await Promise.all(moved.map((item) => updateInvestigationItem(item.id, {
          x: item.x, y: item.y, width: item.width, height: item.height,
        })))
        setUndoState({ kind: 'move', before: gesture.before })
        for (const before of gesture.before) {
          void channelRef.current?.send({ type: 'broadcast', event: 'item-move-end', payload: { user_id: userId, item_id: before.id } })
        }
      } else if (gesture.type === 'resize') {
        const item = itemsRef.current.find((entry) => entry.id === gesture.before.id)
        if (!item) return
        await updateInvestigationItem(item.id, { x: item.x, y: item.y, width: item.width, height: item.height })
        setUndoState({ kind: 'move', before: [gesture.before] })
      } else {
        const wire = wires.find((entry) => entry.id === gesture.before.id)
        if (!wire) return
        await updateInvestigationWire(wire.id, { offset: wire.offset })
        setUndoState({ kind: 'wire-offset', id: wire.id, offset: gesture.before.offset })
      }
    } catch (reason) {
      announceError(reason)
      await refreshContent()
    } finally {
      setBusy(false)
    }
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault()
    const pointer = stagePoint(event)
    if (event.ctrlKey || event.metaKey) {
      const world = worldPoint(pointer)
      const nextZoom = limit(zoom * (event.deltaY < 0 ? 1.08 : 0.92), 0.3, 1.5)
      setZoom(nextZoom)
      setPan({ x: pointer.x - world.x * nextZoom, y: pointer.y - world.y * nextZoom })
    } else {
      setPan((current) => ({ x: current.x - event.deltaX, y: current.y - event.deltaY }))
    }
  }

  function handleItemClick(item: InvestigationItem) {
    if (wireMode) {
      if (!wireSource) {
        setWireSource(item.id)
        showMessage('Origem selecionada. Clique em qualquer parte de outro cartão para concluir o fio.')
        return
      }
      if (wireSource === item.id) {
        setWireSource('')
        return
      }
      void addWire(wireSource, item.id)
      return
    }
    if (showTrash) return
    setSelectedWireId('')
  }

  async function addWire(sourceId: string, targetId: string) {
    if (!currentBoard || currentBoard.archived_at) return
    setBusy(true)
    setError('')
    try {
      const wire = await createInvestigationWire({
        campaign_id: campaignId,
        board_id: currentBoard.id,
        source_item_id: sourceId,
        target_item_id: targetId,
        category_id: wireCategoryDraft || null,
        label: wireLabelDraft.trim(),
      })
      setWires((current) => [...current, wire])
      setWireMode(false)
      setWireSource('')
      setSelectedWireId(wire.id)
      setWireLabelDraft('')
      showMessage('Fio salvo e sincronizado com a campanha.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function createItem(kind: InvestigationItemKind = 'note') {
    if (!currentBoard || currentBoard.archived_at) return
    const center = stageRef.current
      ? worldPoint({ x: stageRef.current.clientWidth / 2, y: stageRef.current.clientHeight / 2 })
      : { x: 300, y: 200 }
    const width = kind === 'image' ? 320 : 280
    const height = kind === 'image' ? 220 : 190
    setBusy(true)
    setError('')
    try {
      const created = await createInvestigationItem({
        campaign_id: campaignId,
        board_id: currentBoard.id,
        item_kind: kind,
        title: kind === 'note' ? 'Nova nota' : ITEM_KINDS.find((entry) => entry.value === kind)?.label ?? 'Nova pista',
        content: '',
        tags: [],
        storage_path: null,
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
      })
      setItems((current) => [...current, created])
      itemsRef.current = [...itemsRef.current, created]
      setSelected([created.id], '', created)
      setSelectedWireId('')
      showMessage('Item salvo no mural.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function uploadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !currentBoard || currentBoard.archived_at) return
    setBusy(true)
    setError('')
    const itemId = id()
    let uploadedPath = ''
    try {
      const blob = await compressImage(file)
      const finalPath = `${campaignId}/${currentBoard.id}/${itemId}/${itemId}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`
      uploadedPath = finalPath
      await uploadInvestigationImage(finalPath, blob)
      const center = stageRef.current
        ? worldPoint({ x: stageRef.current.clientWidth / 2, y: stageRef.current.clientHeight / 2 })
        : { x: 300, y: 200 }
      const width = 360
      const height = 280
      const created = await createInvestigationItem({
        id: itemId,
        campaign_id: campaignId,
        board_id: currentBoard.id,
        item_kind: 'image',
        title: file.name.slice(0, 200),
        content: '',
        tags: [],
        storage_path: finalPath,
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
      })
      setItems((current) => [...current, created])
      itemsRef.current = [...itemsRef.current, created]
      const localUrl = URL.createObjectURL(blob)
      blobUrlsRef.current.add(localUrl)
      setImageUrls((current) => ({ ...current, [finalPath]: localUrl }))
      setSelected([created.id], '', created)
      showMessage('Imagem comprimida e salva no armazenamento privado da campanha.')
    } catch (reason) {
      if (uploadedPath) {
        try {
          await removeInvestigationImage(uploadedPath)
        } catch (cleanupError) {
          console.error('[investigação.sys] Não foi possível remover o arquivo de imagem após uma falha.', cleanupError)
        }
      }
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function saveSelectedItem() {
    if (!selectedItem || !mayEditSelectedItem) return
    const tags = itemTagsDraft.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 20)
    setBusy(true)
    setError('')
    try {
      await updateInvestigationItem(selectedItem.id, {
        title: itemTitleDraft.trim(),
        content: itemContentDraft,
        tags,
      })
      setItems((current) => current.map((item) => item.id === selectedItem.id
        ? { ...item, title: itemTitleDraft.trim(), content: itemContentDraft, tags }
        : item))
      showMessage('Alterações salvas.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function saveSelectedWire() {
    if (!selectedWire || !mayEditSelectedWire) return
    setBusy(true)
    try {
      await updateInvestigationWire(selectedWire.id, { label: wireLabelDraft.trim(), category_id: wireCategoryDraft || null, offset: wireOffsetDraft })
      setWires((current) => current.map((wire) => wire.id === selectedWire.id
        ? { ...wire, label: wireLabelDraft.trim(), category_id: wireCategoryDraft || null, offset: wireOffsetDraft }
        : wire))
      showMessage('Fio atualizado.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function deleteSelection() {
    if (selectedWire && mayEditSelectedWire) {
      try {
        await updateInvestigationWire(selectedWire.id, { deleted_at: new Date().toISOString() })
        setUndoState({ kind: 'wire-delete', id: selectedWire.id })
        setWires((current) => current.map((wire) => wire.id === selectedWire.id ? { ...wire, deleted_at: new Date().toISOString() } : wire))
        setSelectedWireId('')
        showMessage('Fio movido para a lixeira. Use Desfazer para restaurá-lo.')
      } catch (reason) {
        announceError(reason)
      }
      return
    }
    if (currentBoard?.archived_at) return
    const targets = itemsRef.current.filter((item) => selectedIdsRef.current.includes(item.id)
      && !item.deleted_at && (isMaster || item.author_role === 'player'))
    if (!targets.length) return
    try {
      const deletedAt = new Date().toISOString()
      await Promise.all(targets.map((item) => updateInvestigationItem(item.id, { deleted_at: deletedAt })))
      setUndoState({ kind: 'item-delete', ids: targets.map((item) => item.id) })
      const updated = itemsRef.current.map((item) => targets.some((target) => target.id === item.id)
        ? { ...item, deleted_at: deletedAt, deleted_by_user_id: userId }
        : item)
      itemsRef.current = updated
      setItems(updated)
      setSelected([])
      showMessage('Item movido para a lixeira. Use Desfazer para restaurá-lo.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function restoreItem(item: InvestigationItem) {
    try {
      await updateInvestigationItem(item.id, { deleted_at: null })
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, deleted_at: null, deleted_by_user_id: null } : entry))
      setShowTrash(false)
      showMessage('Item restaurado.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function restoreWire(wire: InvestigationWire) {
    try {
      await updateInvestigationWire(wire.id, { deleted_at: null })
      setWires((current) => current.map((entry) => entry.id === wire.id ? { ...entry, deleted_at: null, deleted_by_user_id: null } : entry))
      setShowTrash(false)
      showMessage('Fio restaurado.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function undoLastAction() {
    const undo = undoState
    if (!undo) return
    try {
      setBusy(true)
      if (undo.kind === 'move') {
        await Promise.all(undo.before.map((entry) => updateInvestigationItem(entry.id, {
          x: entry.x, y: entry.y, width: entry.width, height: entry.height,
        })))
        setItems((current) => current.map((item) => {
          const before = undo.before.find((entry) => entry.id === item.id)
          return before ? { ...item, ...before } : item
        }))
      } else if (undo.kind === 'item-delete') {
        await Promise.all(undo.ids.map((itemId) => updateInvestigationItem(itemId, { deleted_at: null })))
        const restored = itemsRef.current.map((item) => undo.ids.includes(item.id)
          ? { ...item, deleted_at: null, deleted_by_user_id: null }
          : item)
        itemsRef.current = restored
        setItems(restored)
      } else if (undo.kind === 'wire-delete') {
        await updateInvestigationWire(undo.id, { deleted_at: null })
        setWires((current) => current.map((wire) => wire.id === undo.id ? { ...wire, deleted_at: null, deleted_by_user_id: null } : wire))
      } else {
        await updateInvestigationWire(undo.id, { offset: undo.offset })
        setWires((current) => current.map((wire) => wire.id === undo.id ? { ...wire, offset: undo.offset } : wire))
      }
      setUndoState(null)
      showMessage('Última ação desfeita.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function addBoard(event: FormEvent) {
    event.preventDefault()
    if (!newBoardTitle.trim()) return
    setBusy(true)
    try {
      const board = await createInvestigationBoard(campaignId, newBoardTitle)
      setNewBoardTitle('')
      await refreshBoards()
      showMessage(`Mural “${board.title}” criado. Abra-o na lista quando quiser acessá-lo.`)
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function saveBoardTitle() {
    if (!currentBoard || !boardTitleDraft.trim()) return
    try {
      await updateInvestigationBoard(currentBoard.id, { title: boardTitleDraft.trim() })
      setBoards((current) => current.map((board) => board.id === currentBoard.id ? { ...board, title: boardTitleDraft.trim() } : board))
      showMessage('Nome do mural atualizado.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function toggleArchiveBoard() {
    if (!currentBoard) return
    const archivedAt = currentBoard.archived_at ? null : new Date().toISOString()
    try {
      await updateInvestigationBoard(currentBoard.id, { archived_at: archivedAt })
      setBoards((current) => current.map((board) => board.id === currentBoard.id ? { ...board, archived_at: archivedAt } : board))
      showMessage(archivedAt ? 'Mural arquivado. Mestres ainda podem restaurá-lo.' : 'Mural restaurado.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function removeBoard() {
    if (!currentBoard || !window.confirm(`Apagar permanentemente o mural “${currentBoard.title}” e suas imagens?`)) return
    setBusy(true)
    try {
      await deleteInvestigationBoard(currentBoard.id)
      setBoards((current) => current.filter((board) => board.id !== currentBoard.id))
      closeBoard()
      showMessage('Mural e imagens removidos.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  function openBoard(board: InvestigationBoard) {
    boardIdRef.current = board.id
    setBoardId(board.id)
    setBoardTitleDraft(board.title)
    setSelected([], '')
    setSearch('')
    setKindFilter('all')
    setShowTrash(false)
    setWireMode(false)
    setWireSource('')
    setPan({ x: 0, y: 0 })
    setZoom(0.55)
  }

  function closeBoard() {
    boardIdRef.current = ''
    setBoardId('')
    setBoardTitleDraft('')
    setSelected([], '')
    setCategories([])
    setItems([])
    itemsRef.current = []
    setWires([])
    setImageUrls({})
    setRemotePositions({})
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url)
    blobUrlsRef.current.clear()
    setSearch('')
    setKindFilter('all')
    setWireMode(false)
    setWireSource('')
    setShowTrash(false)
    setShowHidden(false)
    setSidebarOpen(false)
    setPanMode(false)
    panModeRef.current = false
    setPan({ x: 0, y: 0 })
    setZoom(0.55)
  }

  async function addCategory(event: FormEvent) {
    event.preventDefault()
    if (!newCategoryName.trim()) return
    try {
      const category = await createInvestigationCategory({ campaignId, name: newCategoryName, color: newCategoryColor })
      setCategories((current) => [...current, category])
      setWireCategoryDraft(category.id)
      setNewCategoryName('')
      showMessage('Categoria adicionada à legenda da campanha.')
    } catch (reason) {
      announceError(reason)
    }
  }

  function editCategory(category: InvestigationCategory) {
    if (!isMaster) return
    setEditingCategoryId(category.id)
    setEditingCategoryName(category.name)
    setEditingCategoryColor(category.color)
    setMergeCategoryId('')
  }

  async function saveCategoryEdit() {
    if (!editingCategoryId || !editingCategoryName.trim()) return
    try {
      await updateInvestigationCategory(editingCategoryId, { name: editingCategoryName.trim(), color: editingCategoryColor })
      setCategories((current) => current.map((entry) => entry.id === editingCategoryId
        ? { ...entry, name: editingCategoryName.trim(), color: editingCategoryColor }
        : entry))
      setEditingCategoryId('')
      showMessage('Categoria atualizada.')
    } catch (reason) {
      announceError(reason)
    }
  }

  function deleteCategory(category: InvestigationCategory) {
    if (!isMaster) return
    const choices = categories.filter((entry) => entry.id !== category.id)
    setMergeCategoryId(category.id)
    setMergeCategoryTarget(choices[0]?.id ?? '')
    setEditingCategoryId('')
  }

  async function confirmCategoryMerge(category: InvestigationCategory) {
    if (mergeCategoryId !== category.id) return
    const targetId = mergeCategoryTarget || null
    if (!window.confirm(`Confirmar a mesclagem de “${category.name}”${targetId ? ` para “${categories.find((entry) => entry.id === targetId)?.name}”` : ''}?`)) return
    try {
      await mergeInvestigationCategory(category.id, targetId)
      setCategories((current) => current.filter((entry) => entry.id !== category.id))
      setWires((current) => current.map((wire) => wire.category_id === category.id ? { ...wire, category_id: targetId } : wire))
      if (wireCategoryDraft === category.id) setWireCategoryDraft(targetId ?? '')
      setMergeCategoryId('')
      showMessage('Categoria mesclada.')
    } catch (reason) {
      announceError(reason)
    }
  }

  async function resolveRequest(request: InvestigationJoinRequest, approve: boolean) {
    setBusy(true)
    try {
      if (approve) await approveInvestigationRequest(request.id)
      else await denyInvestigationRequest(request.id)
      await refreshRoster()
      showMessage(approve ? `Acesso de ${request.requested_name} aprovado para investigação.sys.` : `Solicitação de ${request.requested_name} recusada.`)
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function removeDevice(device: InvestigationDevice) {
    if (!window.confirm(`Remover o acesso de ${device.player_name} (${device.character_name}) ao mural de investigação?`)) return
    try {
      await revokeInvestigationDevice(device.id)
      await refreshRoster()
      showMessage('Acesso deste dispositivo revogado somente em investigação.sys.')
    } catch (reason) {
      announceError(reason)
    }
  }

  function downloadBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  function exportJson() {
    if (!currentBoard) return
    const packageData: InvestigationExport = {
      schema: 'muthr-investigation',
      version: 1,
      title: currentBoard.title,
      categories: categories.map(({ id: categoryId, name, color }) => ({ id: categoryId, name, color })),
      items: items.filter((item) => !item.deleted_at && (isMaster || !item.hidden)).map((item) => ({
        id: item.id,
        item_kind: item.item_kind,
        title: item.title,
        content: item.content,
        tags: item.tags,
        storage_path: item.storage_path,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        hidden: item.hidden,
      })),
      wires: wires.filter((wire) => !wire.deleted_at && (isMaster || !wire.hidden)).map((wire) => ({
        id: wire.id,
        source_item_id: wire.source_item_id,
        target_item_id: wire.target_item_id,
        category_id: wire.category_id,
        label: wire.label,
        offset: wire.offset,
        hidden: wire.hidden,
      })),
    }
    downloadBlob(new Blob([JSON.stringify(packageData, null, 2)], { type: 'application/json' }), `${currentBoard.title.replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 60) || 'investigacao'}.json`)
  }

  async function exportPng() {
    if (!currentBoard) return
    setBusy(true)
    try {
      const drawableItems = items.filter((item) => !item.deleted_at && (isMaster || !item.hidden))
      if (!drawableItems.length) throw new Error('Adicione ao menos um item antes de exportar o mural.')
      const minX = Math.min(...drawableItems.map((item) => item.x)) - 50
      const minY = Math.min(...drawableItems.map((item) => item.y)) - 50
      const maxX = Math.max(...drawableItems.map((item) => item.x + item.width)) + 50
      const maxY = Math.max(...drawableItems.map((item) => item.y + item.height)) + 50
      const scale = Math.min(1, 2400 / Math.max(1, maxX - minX), 1600 / Math.max(1, maxY - minY))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round((maxX - minX) * scale))
      canvas.height = Math.max(1, Math.round((maxY - minY) * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('O navegador não conseguiu preparar a exportação PNG.')
      const texture = new Image()
      texture.src = kraftTexture
      await new Promise<void>((resolve, reject) => {
        texture.onload = () => resolve()
        texture.onerror = () => reject(new Error('Não foi possível carregar a textura do mural.'))
      })
      context.save()
      context.scale(scale, scale)
      context.translate(-minX, -minY)
      for (let x = minX; x < maxX; x += texture.width) {
        for (let y = minY; y < maxY; y += texture.height) context.drawImage(texture, x, y)
      }
      for (const wire of wires.filter((entry) => !entry.deleted_at && (isMaster || !entry.hidden))) {
        const source = itemIndex.get(wire.source_item_id)
        const target = itemIndex.get(wire.target_item_id)
        if (!source || !target || source.deleted_at || target.deleted_at) continue
        const sourceX = source.x + source.width / 2
        const sourceY = source.y
        const targetX = target.x + target.width / 2
        const targetY = target.y
        const category = wire.category_id ? categoryIndex.get(wire.category_id) : null
        context.beginPath()
        context.moveTo(sourceX, sourceY)
        context.quadraticCurveTo((sourceX + targetX) / 2, (sourceY + targetY) / 2 + wire.offset, targetX, targetY)
        context.lineWidth = 5
        context.strokeStyle = category?.color ?? '#765c44'
        context.stroke()
        if (wire.label) {
          context.font = '15px sans-serif'
          context.fillStyle = '#281f16'
          context.fillText(wire.label, (sourceX + targetX) / 2, (sourceY + targetY) / 2 + wire.offset - 5)
        }
      }
      for (const item of drawableItems) {
        if (item.deleted_at) continue
        context.fillStyle = 'rgba(255, 252, 238, .88)'
        context.strokeStyle = '#5c4936'
        context.lineWidth = 2
        context.fillRect(item.x, item.y, item.width, item.height)
        context.strokeRect(item.x, item.y, item.width, item.height)
        context.fillStyle = '#32281d'
        context.font = 'bold 18px sans-serif'
        wrapText(context, item.title || 'Sem título', item.x + 14, item.y + 26, item.width - 28, 22, 2)
        let contentTop = item.y + 62
        const imageUrl = item.storage_path ? imageUrls[item.storage_path] : null
        if (item.item_kind === 'image' && imageUrl) {
          const image = new Image()
          image.crossOrigin = 'anonymous'
          image.src = imageUrl
          await new Promise<void>((resolve, reject) => {
            image.onload = () => resolve()
            image.onerror = () => reject(new Error('Não foi possível carregar uma imagem privada para a exportação PNG.'))
          })
          const maxHeight = Math.min(150, item.height * .58)
          const scale = Math.min((item.width - 28) / image.width, maxHeight / image.height)
          const imageWidth = image.width * scale
          const imageHeight = image.height * scale
          context.drawImage(image, item.x + (item.width - imageWidth) / 2, contentTop, imageWidth, imageHeight)
          contentTop += imageHeight + 8
        }
        context.font = '14px sans-serif'
        wrapText(context, item.content || (item.item_kind === 'image' ? 'Imagem anexada' : ''), item.x + 14, contentTop, item.width - 28, 19, 8)
      }
      context.restore()
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('O navegador não conseguiu gerar o arquivo PNG.')
      downloadBlob(blob, `${currentBoard.title.replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 60) || 'investigacao'}.png`)
      showMessage('Imagem PNG exportada.')
    } catch (reason) {
      announceError(reason)
    } finally {
      setBusy(false)
    }
  }

  async function importJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImporting(true)
    setError('')
    let createdBoard: InvestigationBoard | null = null
    try {
      const imported = parseInvestigationExport(await file.text())
      createdBoard = await createInvestigationBoard(campaignId, imported.title)
      const categoryIds = new Map<string, string>()
      for (const category of imported.categories) {
        const created = await createInvestigationCategory({ campaignId, name: category.name, color: category.color })
        categoryIds.set(category.id, created.id)
      }
      const itemIds = new Map<string, string>()
      for (const item of imported.items) {
        const newId = id()
        itemIds.set(item.id, newId)
        const created = await createInvestigationItem({
          id: newId,
          campaign_id: campaignId,
          board_id: createdBoard.id,
          item_kind: item.item_kind,
          title: item.title,
          content: item.content,
          tags: item.tags,
          storage_path: null,
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
        })
        if (isMaster && item.hidden) await updateInvestigationItem(created.id, { hidden: true })
      }
      for (const wire of imported.wires) {
        const sourceId = itemIds.get(wire.source_item_id)
        const targetId = itemIds.get(wire.target_item_id)
        if (!sourceId || !targetId) throw new Error('O arquivo contém uma conexão incompleta.')
        const created = await createInvestigationWire({
          campaign_id: campaignId,
          board_id: createdBoard.id,
          source_item_id: sourceId,
          target_item_id: targetId,
          category_id: wire.category_id ? categoryIds.get(wire.category_id) ?? null : null,
          label: wire.label,
        })
        if (isMaster && wire.hidden) await updateInvestigationWire(created.id, { hidden: true })
      }
      await refreshBoards()
      closeBoard()
      showMessage('Arquivo validado e importado. O novo mural está disponível na lista.')
    } catch (reason) {
      if (createdBoard) {
        try {
          await deleteInvestigationBoard(createdBoard.id)
        } catch (cleanupError) {
          console.error('[investigação.sys] Falha ao limpar importação incompleta.', cleanupError)
        }
      }
      announceError(reason)
    } finally {
      setImporting(false)
    }
  }

  const wirePath = useCallback((wire: InvestigationWire, offsetIndex: number, wireCount: number): {
    path: string
    labelX: number
    labelY: number
    start: XY
    control: XY
    end: XY
  } | null => {
    const source = itemIndex.get(wire.source_item_id)
    const target = itemIndex.get(wire.target_item_id)
    if (!source || !target) return null
    const sourcePosition = remotePositions[source.id]
    const targetPosition = remotePositions[target.id]
    const start = {
      x: (sourcePosition?.x ?? source.x) + source.width / 2,
      y: (sourcePosition?.y ?? source.y) + 2,
    }
    const end = {
      x: (targetPosition?.x ?? target.x) + target.width / 2,
      y: (targetPosition?.y ?? target.y) + 2,
    }
    const dx = end.x - start.x
    const dy = end.y - start.y
    const length = Math.max(1, Math.hypot(dx, dy))
    const parallelOffset = (offsetIndex - (wireCount - 1) / 2) * 18
    const offset = wire.offset + parallelOffset
    const control = {
      x: (start.x + end.x) / 2 - (dy / length) * offset,
      y: (start.y + end.y) / 2 + (dx / length) * offset,
    }
    return {
      path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
      labelX: control.x,
      labelY: control.y - 7,
      start,
      control,
      end,
    }
  }, [itemIndex, remotePositions])

  function wireAnchor(item: InvestigationItem): XY {
    const remote = remotePositions[item.id]
    return {
      x: (remote?.x ?? item.x) + item.width / 2,
      y: (remote?.y ?? item.y) + 2,
    }
  }

  const wireSourceItem = wireSource ? itemIndex.get(wireSource) : undefined
  const wireSourceAnchor = wireSourceItem ? wireAnchor(wireSourceItem) : null
  const wireViewport = {
    left: -pan.x / zoom,
    top: -pan.y / zoom,
    width: stageSize.width / zoom,
    height: stageSize.height / zoom,
  }
  const viewportMargin = Math.max(500, 300 / zoom)
  const visibleBounds = {
    left: wireViewport.left - viewportMargin,
    top: wireViewport.top - viewportMargin,
    right: wireViewport.left + wireViewport.width + viewportMargin,
    bottom: wireViewport.top + wireViewport.height + viewportMargin,
  }
  const visibleItems = useMemo(() => activeItems.filter((item) => {
    const remote = remotePositions[item.id]
    const x = remote?.x ?? item.x
    const y = remote?.y ?? item.y
    return selectedIds.includes(item.id)
      || wireSource === item.id
      || (x + item.width >= visibleBounds.left
        && x <= visibleBounds.right
        && y + item.height >= visibleBounds.top
        && y <= visibleBounds.bottom)
  }), [
    activeItems,
    remotePositions,
    selectedIds,
    wireSource,
    visibleBounds.left,
    visibleBounds.right,
    visibleBounds.top,
    visibleBounds.bottom,
  ])

  const pathsPerPair = useMemo(() => {
    const counts = new Map<string, number>()
    for (const wire of activeWires) {
      const pair = [wire.source_item_id, wire.target_item_id].sort().join(':')
      counts.set(pair, (counts.get(pair) ?? 0) + 1)
    }
    const indexes = new Map<string, number>()
    return new Map(activeWires.map((wire) => {
      const pair = [wire.source_item_id, wire.target_item_id].sort().join(':')
      const index = indexes.get(pair) ?? 0
      indexes.set(pair, index + 1)
      return [wire.id, { index, count: counts.get(pair) ?? 1 }] as const
    }))
  }, [activeWires])

  const visibleWires = useMemo(() => activeWires.filter((wire) => {
    const pairPosition = pathsPerPair.get(wire.id)
    const path = wirePath(wire, pairPosition?.index ?? 0, pairPosition?.count ?? 1)
    if (!path) return false
    const minX = Math.min(path.start.x, path.control.x, path.end.x)
    const maxX = Math.max(path.start.x, path.control.x, path.end.x)
    const minY = Math.min(path.start.y, path.control.y, path.end.y)
    const maxY = Math.max(path.start.y, path.control.y, path.end.y)
    return maxX >= visibleBounds.left && minX <= visibleBounds.right
      && maxY >= visibleBounds.top && minY <= visibleBounds.bottom
  }), [
    activeWires,
    pathsPerPair,
    visibleBounds.left,
    visibleBounds.right,
    visibleBounds.top,
    visibleBounds.bottom,
    wirePath,
  ])

  useEffect(() => {
    const targetBoardId = currentBoard?.id
    if (!targetBoardId) return
    const paths = [...new Set(visibleItems
      .map((item) => item.storage_path)
      .filter((path): path is string => path !== null && !imageUrls[path]))]
      .filter((path) => !imageLoadingRef.current.has(path))
    if (!paths.length) return
    paths.forEach((path) => imageLoadingRef.current.add(path))
    let active = true
    void getInvestigationImageUrls(paths)
      .then((urls) => {
        if (active && targetBoardId === boardIdRef.current) {
          setImageUrls((current) => ({ ...current, ...urls }))
        }
      })
      .catch(announceError)
      .finally(() => paths.forEach((path) => imageLoadingRef.current.delete(path)))
    return () => { active = false }
  }, [announceError, currentBoard?.id, imageUrls, visibleItems])

  function setZoomAroundCenter(next: number) {
    const stage = stageRef.current
    if (!stage) {
      setZoom(limit(next, 0.3, 1.5))
      return
    }
    const center = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }
    const world = worldPoint(center)
    const nextZoom = limit(next, 0.3, 1.5)
    setZoom(nextZoom)
    setPan({ x: center.x - world.x * nextZoom, y: center.y - world.y * nextZoom })
  }

  function centerBoardView() {
    const stage = stageRef.current
    const visibleItems = items.filter((item) => !item.deleted_at && (isMaster || !item.hidden))
    const bounds = visibleItems.reduce(
      (result, item) => ({
        minX: Math.min(result.minX, item.x),
        minY: Math.min(result.minY, item.y),
        maxX: Math.max(result.maxX, item.x + item.width),
        maxY: Math.max(result.maxY, item.y + item.height),
      }),
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
    )
    const contentCenter = visibleItems.length
      ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
      : { x: 0, y: 0 }
    const nextZoom = stage && visibleItems.length
      ? limit(Math.min(
        stage.clientWidth / Math.max(1, bounds.maxX - bounds.minX + 160),
        stage.clientHeight / Math.max(1, bounds.maxY - bounds.minY + 160),
        0.55,
      ), 0.3, 1.5)
      : 0.55
    setZoom(nextZoom)
    setPan(stage
      ? { x: stage.clientWidth / 2 - contentCenter.x * nextZoom, y: stage.clientHeight / 2 - contentCenter.y * nextZoom }
      : { x: 0, y: 0 })
  }

  if (!supabase) {
    return <section className="inv-shell"><div className="inv-error" role="alert">Supabase não está configurado neste ambiente.</div></section>
  }

  if (loading) {
    return <section className="inv-shell"><div className="inv-loading">SINCRONIZANDO INVESTIGAÇÃO.SYS…</div></section>
  }

  if (!isMaster && access && access.status !== 'active') {
    return <section className="inv-shell">
      <header className="inv-header">
        <div><p className="inv-kicker">INVESTIGAÇÃO.SYS // {campaignName}</p><h1>Acesso ao mural</h1></div>
        <span className="inv-connection"><i className={realtimeStatus === 'connected' ? 'is-online' : ''} />{realtimeStatus === 'connected' ? 'SINCRONIZADO' : 'AGUARDANDO CONEXÃO'}</span>
      </header>
      {error && <p className="inv-error" role="alert">{error}</p>}
      <div className="inv-access-card">
        <span className="inv-access-glyph">{access.status === 'pending' ? '…' : '×'}</span>
        <h2>{access.status === 'pending' ? 'Aguardando autorização do mestre' : 'Solicitação não aprovada'}</h2>
        <p>{access.status === 'pending'
          ? `O nome ${access.characterName} já está vinculado a uma investigação. O mestre precisa aprovar esta identidade antes de você acessar o mural.`
          : `O acesso de ${access.characterName} não foi aprovado. Você pode solicitar uma nova análise.`}</p>
        {access.status === 'denied' && <button className="inv-button inv-button--primary" type="button" disabled={busy} onClick={() => void refreshAccess(true)}>SOLICITAR NOVA ANÁLISE</button>}
        <p className="inv-privacy-note">A aprovação libera somente investigação.sys; as permissões dos demais aplicativos não foram alteradas.</p>
      </div>
    </section>
  }

  return <section className={`inv-shell ${currentBoard ? 'inv-shell--board-open' : ''}`} aria-label="Investigação.sys">
    <header className={`inv-header ${currentBoard ? 'inv-open-header' : ''}`}>
      {currentBoard
        ? <>
          <button className="inv-back-button" type="button" onClick={closeBoard} aria-label="Voltar para o MU/TH/R 6000">
            <span aria-hidden="true">←</span><span>MU/TH/R 6000</span>
          </button>
          <div className="inv-open-title">
            <p className="inv-kicker">INVESTIGAÇÃO.SYS // {campaignName}</p>
            <h1>{currentBoard.title}</h1>
          </div>
          <div className="inv-header-status">
            <span className="inv-connection"><i className={realtimeStatus === 'connected' ? 'is-online' : ''} />{realtimeStatus === 'connected' ? 'TEMPO REAL' : 'RECONEXÃO'}</span>
            <span className="inv-role">{isMaster ? 'CONTROLE DO MESTRE' : 'TRIPULAÇÃO'}</span>
          </div>
        </>
        : <>
          <div className="inv-brand">
            <p className="inv-kicker">MU/TH/R 6000 // INVESTIGAÇÃO.SYS</p>
            <h1>Murais de investigação</h1>
            <p>{campaignName} <span>·</span> {isMaster ? 'MESTRE' : access?.characterName ?? identityName}</p>
          </div>
          <div className="inv-header-status">
            <span className="inv-connection"><i className={realtimeStatus === 'connected' ? 'is-online' : ''} />{realtimeStatus === 'connected' ? 'TEMPO REAL' : 'RECONEXÃO'}</span>
            <span className="inv-role">{isMaster ? 'CONTROLE DO MESTRE' : 'TRIPULAÇÃO'}</span>
          </div>
        </>}
    </header>

    {error && <div className="inv-error" role="alert"><span>{error}</span><button type="button" aria-label="Fechar erro" onClick={() => setError('')}>×</button></div>}
    {notice && <div className="inv-notice" role="status">{notice}<button type="button" aria-label="Fechar aviso" onClick={() => setNotice('')}>×</button></div>}

    {!currentBoard && isMaster && <section className="inv-board-controls" aria-label="Criar mural">
      <form className="inv-create-board" onSubmit={(event) => void addBoard(event)}>
        <input aria-label="Nome do novo mural" value={newBoardTitle} onChange={(event) => setNewBoardTitle(event.target.value)} maxLength={120} placeholder="Novo mural…" />
        <button className="inv-button inv-button--primary" type="submit" disabled={busy || !newBoardTitle.trim()}>CRIAR</button>
      </form>
    </section>}
    {currentBoard && isMaster && <section className="inv-board-controls" aria-label="Gerenciar mural">
        <input className="inv-board-rename" aria-label="Renomear mural" value={boardTitleDraft} onChange={(event) => setBoardTitleDraft(event.target.value)} maxLength={120} />
        <button className="inv-button" type="button" onClick={() => void saveBoardTitle()} disabled={busy || boardTitleDraft.trim() === currentBoard.title}>RENOMEAR</button>
        <button className="inv-button" type="button" onClick={() => void toggleArchiveBoard()} disabled={busy}>{currentBoard.archived_at ? 'RESTAURAR' : 'ARQUIVAR'}</button>
        <button className="inv-button inv-button--danger" type="button" onClick={() => void removeBoard()} disabled={busy}>APAGAR</button>
    </section>}

    {!currentBoard && isMaster && boards.length === 0 && <div className="inv-empty-board"><h2>Crie o primeiro mural da campanha</h2><p>Os murais são privados da campanha e recebem conteúdo somente de participantes autorizados.</p></div>}
    {!currentBoard && !isMaster && boards.length === 0 && <div className="inv-empty-board"><h2>Nenhum mural disponível</h2><p>O mestre ainda não criou um mural de investigação nesta campanha.</p></div>}
    {!currentBoard && boards.length > 0 && <div className="inv-board-library" aria-label="Murais da campanha">
      {boards.map((board) => <article className="inv-board-card" key={board.id}>
        <div className="inv-board-card-status"><span>{board.archived_at ? 'ARQUIVADO' : 'DISPONÍVEL'}</span><span>{new Date(board.updated_at).toLocaleDateString('pt-BR')}</span></div>
        <h2>{board.title}</h2>
        <p>{board.description || 'Quadro colaborativo de investigação desta campanha.'}</p>
        <button className="inv-button inv-button--primary" type="button" onClick={() => openBoard(board)}>ABRIR MESA <span aria-hidden="true">→</span></button>
      </article>)}
    </div>}

    {currentBoard && <div className="inv-workspace">
      <div className="inv-main">
        <div className="inv-toolbar">
          <div className="inv-toolbar-group">
            {ITEM_KINDS.map((kind) => <button key={kind.value} className="inv-button" type="button" disabled={busy || Boolean(currentBoard.archived_at)} onClick={() => void createItem(kind.value)}>+ {kind.label}</button>)}
            <button className="inv-button" type="button" disabled={busy || Boolean(currentBoard.archived_at)} onClick={() => imageInputRef.current?.click()}>+ IMAGEM</button>
            <input ref={imageInputRef} className="inv-file-input" type="file" accept="image/*" onChange={(event) => void uploadImage(event)} />
          </div>
          <div className="inv-toolbar-group inv-toolbar-tools">
            <button className="inv-button inv-mobile-sidebar-toggle" type="button" onClick={() => setSidebarOpen((open) => !open)} aria-expanded={sidebarOpen} aria-controls="inv-investigation-sidebar">{sidebarOpen ? 'FECHAR PAINEL' : 'ABRIR PAINEL'}</button>
            <button className={`inv-button ${panMode ? 'is-active' : ''}`} type="button" onClick={() => { const next = !panModeRef.current; panModeRef.current = next; setPanMode(next) }} aria-pressed={panMode}>{panMode ? 'SAIR DO MODO MOVER' : 'MOVER QUADRO'}</button>
            <button className={`inv-button ${wireMode ? 'is-active' : ''}`} type="button" disabled={Boolean(currentBoard.archived_at)} onClick={toggleWireMode} aria-pressed={wireMode}>{wireMode ? 'CANCELAR FIAÇÃO' : 'CRIAR FIO'}</button>
            <button className="inv-button" type="button" onClick={() => void undoLastAction()} disabled={!undoState || busy}>DESFAZER</button>
            <button className={`inv-button ${showTrash ? 'is-active' : ''}`} type="button" onClick={() => setShowTrash((current) => !current)} aria-pressed={showTrash}>{showTrash ? 'VOLTAR AO MURAL' : 'LIXEIRA'}</button>
            {isMaster && <button className={`inv-button ${showHidden ? 'is-active' : ''}`} type="button" onClick={() => setShowHidden((current) => !current)} aria-pressed={showHidden}>{showHidden ? 'OCULTAR ITENS' : 'ITENS OCULTOS'}</button>}
            <button className="inv-button" type="button" onClick={exportJson}>EXPORTAR JSON</button>
            <button className="inv-button" type="button" onClick={() => importInputRef.current?.click()} disabled={importing}>IMPORTAR JSON</button>
            <input ref={importInputRef} className="inv-file-input" type="file" accept="application/json,.json" onChange={(event) => void importJson(event)} />
            <button className="inv-button" type="button" onClick={() => void exportPng()} disabled={busy}>EXPORTAR PNG</button>
          </div>
        </div>

        <div className="inv-filterbar">
          <label className="inv-search"><span>BUSCAR NO MURAL</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Texto, pista ou etiqueta…" /></label>
          <label><span>TIPO</span><select value={kindFilter} onChange={(event) => setKindFilter(event.target.value)}><option value="all">Todos</option>{ITEM_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}<option value="image">IMAGEM</option></select></label>
          <span className="inv-filter-hint">Itens fora do filtro permanecem no quadro.</span>
          <span className="inv-zoom-controls"><button type="button" aria-label="Diminuir zoom" onClick={() => setZoomAroundCenter(zoom - .1)}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Aumentar zoom" onClick={() => setZoomAroundCenter(zoom + .1)}>+</button><button type="button" onClick={centerBoardView}>CENTRAR</button></span>
        </div>

        {currentBoard.archived_at && <div className="inv-archived-banner">MURAL ARQUIVADO — somente o mestre pode restaurar ou apagar este conteúdo.</div>}
        <div
          ref={stageRef}
          className={`inv-stage ${panMode ? 'inv-stage--pan' : ''} ${wireMode ? 'inv-stage--wire' : ''} ${showTrash ? 'inv-stage--trash' : ''}`}
          role="application"
          aria-label="Quadro de investigação interativo. Use Shift para alternar o modo de mover o quadro."
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={(event) => void handleStagePointerUp(event)}
          onPointerCancel={(event) => void handleStagePointerUp(event)}
          onWheel={handleWheel}
          style={{
            backgroundImage: showTrash ? 'none' : `url("${kraftTexture}")`,
            backgroundSize: `${380 * zoom}px auto`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
        >
          <div className="inv-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
            <svg
              className="inv-wires-layer"
              width={wireViewport.width}
              height={wireViewport.height}
              viewBox={`${wireViewport.left} ${wireViewport.top} ${wireViewport.width} ${wireViewport.height}`}
              preserveAspectRatio="none"
              style={{ left: wireViewport.left, top: wireViewport.top }}
              aria-label="Conexões entre evidências"
            >
              <defs><filter id="inv-wire-shadow"><feDropShadow dx="0" dy="2" stdDeviation="1.5" floodColor="#231a12" floodOpacity=".42" /></filter></defs>
              {visibleWires.map((wire) => {
                const pairPosition = pathsPerPair.get(wire.id)
                const path = wirePath(wire, pairPosition?.index ?? 0, pairPosition?.count ?? 1)
                if (!path) return null
                const category = wire.category_id ? categoryIndex.get(wire.category_id) : null
                const selected = selectedWireId === wire.id
                const related = selected
                  || selectedIds.includes(wire.source_item_id)
                  || selectedIds.includes(wire.target_item_id)
                const dimmed = (selectedWireId !== '' || selectedIds.length > 0) && !related
                const wireColor = dimmed ? '#eee8dc' : category?.color ?? '#765c44'
                return <g key={wire.id} className={`inv-wire ${selected ? 'is-selected' : ''} ${related ? 'is-related' : ''} ${dimmed ? 'is-dimmed' : ''} ${wire.hidden ? 'is-hidden' : ''}`} onClick={(event) => { event.stopPropagation(); setSelected([], wire.id); setWireLabelDraft(wire.label); setWireCategoryDraft(wire.category_id ?? ''); setWireOffsetDraft(wire.offset) }}>
                  <path d={path.path} stroke={wireColor} strokeWidth={selected ? 7 : 5} filter="url(#inv-wire-shadow)" />
                  <circle className="inv-wire-endpoint" cx={path.start.x} cy={path.start.y} r="5" fill={wireColor} />
                  <circle className="inv-wire-endpoint" cx={path.end.x} cy={path.end.y} r="5" fill={wireColor} />
                  {wire.label && <text x={path.labelX} y={path.labelY} fill={dimmed ? '#eee8dc' : category?.color ?? '#3b2c1e'} onPointerDown={(event) => handleWireLabelPointerDown(event, wire)}>{wire.label}</text>}
                  <circle className="inv-wire-hit" cx={path.labelX} cy={path.labelY + 3} r="18" />
                </g>
              })}
            </svg>
            {visibleItems.map((item) => {
              const remote = remotePositions[item.id]
              const x = remote?.x ?? item.x
              const y = remote?.y ?? item.y
              const selected = selectedIds.includes(item.id)
              const isDimmed = !matchingItem(item)
              const imageUrl = item.storage_path ? imageUrls[item.storage_path] : undefined
              const contentScale = limit(Math.min(item.width / 280, item.height / 190), 0.65, 2.4)
              return <article
                key={item.id}
                className={`inv-item inv-item--${item.item_kind} ${selected ? 'is-selected' : ''} ${item.hidden ? 'is-hidden' : ''} ${isDimmed ? 'is-dimmed' : ''} ${item.deleted_at ? 'is-deleted' : ''} ${wireSource === item.id ? 'is-wire-source' : ''}`}
                style={{ left: x, top: y, width: item.width, height: item.height, zIndex: selected ? 5 : 2, fontSize: `${14 * contentScale}px` }}
                onPointerDown={(event) => handleItemPointerDown(event, item)}
                onClick={(event) => { event.stopPropagation(); handleItemClick(item) }}
                onDoubleClick={() => { setSelected([item.id]); setSelectedWireId('') }}
                aria-label={`${item.item_kind}: ${item.title || 'Sem título'}`}
              >
                <span className="inv-item-type">{item.item_kind.toUpperCase()}{item.author_role === 'master' ? ' · MESTRE' : ''}{item.hidden ? ' · OCULTO' : ''}</span>
                <strong>{item.title || 'Sem título'}</strong>
                {item.item_kind === 'image' && imageUrl && <img src={imageUrl} alt={item.title || 'Imagem de evidência'} loading="lazy" decoding="async" draggable={false} />}
                {item.item_kind === 'image' && !imageUrl && <span className="inv-image-placeholder">IMAGEM PRIVADA</span>}
                {item.content && <p>{item.content}</p>}
                {item.tags.length > 0 && <span className="inv-tags">{item.tags.map((tag) => <i key={tag}>#{tag}</i>)}</span>}
                <span className="inv-pin" aria-hidden="true" />
                {selected && !item.deleted_at && <button
                  type="button"
                  className="inv-resize-handle"
                  aria-label="Redimensionar item"
                  onPointerDown={(event) => handleResizePointerDown(event, item)}
                />}
              </article>
            })}
            {wireMode && wireSourceAnchor && wireCursor && <svg
              className="inv-wire-preview-layer"
              width={wireViewport.width}
              height={wireViewport.height}
              viewBox={`${wireViewport.left} ${wireViewport.top} ${wireViewport.width} ${wireViewport.height}`}
              preserveAspectRatio="none"
              style={{ left: wireViewport.left, top: wireViewport.top }}
              aria-hidden="true"
            >
              <path
                className="inv-wire-preview"
                d={`M ${wireSourceAnchor.x} ${wireSourceAnchor.y} L ${wireCursor.x} ${wireCursor.y}`}
              />
            </svg>}
          </div>
          {activeItems.length === 0 && <div className="inv-stage-empty">{showTrash ? 'A lixeira está vazia.' : 'Este mural ainda não tem itens. Adicione uma nota, pista ou documento.'}</div>}
          <div className="inv-stage-coordinate">QUADRO {currentBoard.title.toUpperCase()} // {showTrash ? 'LIXEIRA' : 'COLABORATIVO'}</div>
        </div>
      </div>

      {sidebarOpen && <button className="inv-sidebar-backdrop" type="button" onClick={() => setSidebarOpen(false)} aria-label="Fechar barra lateral" />}
      <aside id="inv-investigation-sidebar" className={`inv-inspector ${sidebarOpen ? 'is-open' : ''}`} aria-label="Barra lateral de investigação">
        <div className="inv-sidebar-mobile-header"><span>INVESTIGAÇÃO.SYS</span><button type="button" onClick={() => setSidebarOpen(false)} aria-label="Fechar barra lateral">FECHAR ×</button></div>
        <section className="inv-inspector-section inv-line-inspector">
          <p className="inv-section-kicker">LINHA.INV</p>
          <h2>{selectedWire ? selectedWire.label || 'Linha selecionada' : 'Fios do mural'}</h2>
          {selectedWire?.deleted_at
            ? <div className="inv-trash-entry"><p>Conexão removida.</p><button className="inv-button" type="button" onClick={() => void restoreWire(selectedWire)}>RESTAURAR</button></div>
            : <>
              {!selectedWire && <>
                <p className="inv-line-guide">Para ligar duas pistas, escolha a cor, pressione CRIAR FIO e clique no item de origem e depois no item de destino.</p>
                <button className={`inv-button ${wireMode ? 'is-active' : 'inv-button--primary'}`} type="button" disabled={Boolean(currentBoard?.archived_at)} onClick={toggleWireMode}>{wireMode ? 'CANCELAR FIAÇÃO' : 'CRIAR FIO'}</button>
                {wireMode && <div className="inv-line-composer">
                  <label>RÓTULO DA LINHA<input value={wireLabelDraft} onChange={(event) => setWireLabelDraft(event.target.value)} maxLength={240} placeholder="Ex.: conecta suspeito à evidência" /></label>
                  <p>{wireSource ? 'Clique em qualquer parte do cartão de destino.' : 'Clique em qualquer parte do cartão de origem.'} No celular, use dois dedos para mover e ampliar o quadro.</p>
                </div>}
              </>}
              {selectedWire && <>
                <label>RÓTULO<input value={wireLabelDraft} onChange={(event) => setWireLabelDraft(event.target.value)} maxLength={240} disabled={!mayEditSelectedWire} /></label>
                <label>POSIÇÃO DO RÓTULO<input type="range" min={-300} max={300} step={5} value={wireOffsetDraft} onChange={(event) => setWireOffsetDraft(Number(event.target.value))} disabled={!mayEditSelectedWire} /></label>
                {isMaster && <label className="inv-check"><input type="checkbox" checked={selectedWire.hidden} disabled={Boolean(currentBoard?.archived_at)} onChange={(event) => void updateInvestigationWire(selectedWire.id, { hidden: event.target.checked }).then(() => setWires((current) => current.map((wire) => wire.id === selectedWire.id ? { ...wire, hidden: event.target.checked } : wire))).catch(announceError)} /> Ocultar esta linha dos participantes</label>}
                <div className="inv-inspector-actions">
                  {mayEditSelectedWire && <button className="inv-button inv-button--primary" type="button" disabled={busy} onClick={() => void saveSelectedWire()}>SALVAR LINHA</button>}
                  {mayEditSelectedWire && <button className="inv-button inv-button--danger" type="button" onClick={() => void deleteSelection()}>EXCLUIR LINHA</button>}
                </div>
              </>}
              <p className="inv-section-kicker inv-line-colors-title">ESCOLHER COR</p>
              <div className="inv-line-palette" role="group" aria-label="Cor da linha">
                <button type="button" className={`inv-line-color ${wireCategoryDraft ? '' : 'is-selected'}`} onClick={() => setWireCategoryDraft('')} aria-pressed={!wireCategoryDraft} disabled={Boolean(selectedWire && !mayEditSelectedWire)}>
                  <i className="inv-line-color-empty" /><span>Sem cor</span>
                </button>
                {categories.map((category) => <button
                  type="button"
                  key={category.id}
                  className={`inv-line-color ${wireCategoryDraft === category.id ? 'is-selected' : ''}`}
                  onClick={() => setWireCategoryDraft(category.id)}
                  aria-pressed={wireCategoryDraft === category.id}
                  aria-label={`Usar cor ${category.name}`}
                  disabled={Boolean(selectedWire && !mayEditSelectedWire)}
                >
                  <i style={{ backgroundColor: category.color }} /><span>{category.name}</span>
                </button>)}
              </div>
              {categories.length === 0 && <p className="inv-muted">Crie uma categoria abaixo para escolher a cor das linhas.</p>}
              <p className="inv-section-kicker inv-line-colors-title">CATEGORIAS</p>
              <ul className="inv-category-list">{categories.map((category) => <li key={category.id}>
                <i style={{ backgroundColor: category.color }} />
                {editingCategoryId === category.id
                  ? <div className="inv-category-edit">
                    <input value={editingCategoryName} onChange={(event) => setEditingCategoryName(event.target.value)} maxLength={60} aria-label={`Nome da categoria ${category.name}`} />
                    <select value={editingCategoryColor} onChange={(event) => setEditingCategoryColor(event.target.value)} aria-label={`Cor da categoria ${category.name}`}>{CATEGORY_COLORS.map((color) => <option key={color} value={color}>{color}</option>)}</select>
                    <button type="button" onClick={() => void saveCategoryEdit()}>SALVAR</button>
                    <button type="button" onClick={() => setEditingCategoryId('')}>CANCELAR</button>
                  </div>
                  : <><span>{category.name}</span>{isMaster && <>
                    <button type="button" onClick={() => editCategory(category)} aria-label={`Editar ${category.name}`}>EDITAR</button>
                    <button type="button" onClick={() => deleteCategory(category)} aria-label={`Mesclar ${category.name}`}>MESCLAR</button>
                  </>}</>}
                {isMaster && mergeCategoryId === category.id && <div className="inv-category-edit">
                  <select value={mergeCategoryTarget} onChange={(event) => setMergeCategoryTarget(event.target.value)} aria-label={`Categoria de destino para ${category.name}`}>
                    <option value="">Remover cor das linhas</option>{categories.filter((entry) => entry.id !== category.id).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select>
                  <button type="button" onClick={() => void confirmCategoryMerge(category)}>CONFIRMAR MESCLAGEM</button>
                  <button type="button" onClick={() => setMergeCategoryId('')}>CANCELAR</button>
                </div>}
              </li>)}</ul>
              <form className="inv-category-form" onSubmit={(event) => void addCategory(event)}>
                <input value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} maxLength={60} placeholder="Nova categoria…" aria-label="Nome da categoria" />
                <div className="inv-new-color-palette" role="group" aria-label="Cor da nova categoria">
                  {CATEGORY_COLORS.map((color) => <button
                    key={color}
                    type="button"
                    className={newCategoryColor === color ? 'is-selected' : ''}
                    style={{ backgroundColor: color }}
                    onClick={() => setNewCategoryColor(color)}
                    aria-label={`Selecionar cor ${color}`}
                    aria-pressed={newCategoryColor === color}
                  />)}
                </div>
                <button type="submit" className="inv-button" disabled={!newCategoryName.trim()}>ADICIONAR COR</button>
              </form>
            </>}
        </section>

        {selectedItem && <section className="inv-inspector-section">
          <p className="inv-section-kicker">{((selectedIds.length === 1 ? itemTitleDraft : selectedItem.title).trim() || 'SEM TÍTULO').toUpperCase()}.INV</p>
          <h2>{selectedItem.item_kind.toUpperCase()}</h2>
          {selectedItem.deleted_at
            ? <div className="inv-trash-entry"><p>Movido para a lixeira em {new Date(selectedItem.deleted_at).toLocaleString('pt-BR')}.</p><button className="inv-button" type="button" onClick={() => void restoreItem(selectedItem)}>RESTAURAR</button></div>
            : <>
              <label>TÍTULO<input value={itemTitleDraft} onChange={(event) => setItemTitleDraft(event.target.value)} maxLength={200} disabled={!mayEditSelectedItem || selectedItem.author_role === 'master' && !isMaster} /></label>
              <label>CONTEÚDO<textarea value={itemContentDraft} onChange={(event) => setItemContentDraft(event.target.value)} maxLength={10000} rows={7} disabled={!mayEditSelectedItem || selectedItem.author_role === 'master' && !isMaster} /></label>
              <label>ETIQUETAS<input value={itemTagsDraft} onChange={(event) => setItemTagsDraft(event.target.value)} placeholder="evidência, suspeito" disabled={!mayEditSelectedItem || selectedItem.author_role === 'master' && !isMaster} /></label>
              {isMaster && <label className="inv-check"><input type="checkbox" checked={selectedItem.hidden} disabled={Boolean(currentBoard?.archived_at)} onChange={(event) => void updateInvestigationItem(selectedItem.id, { hidden: event.target.checked }).then(() => setItems((current) => current.map((item) => item.id === selectedItem.id ? { ...item, hidden: event.target.checked } : item))).catch(announceError)} /> Ocultar este item dos participantes</label>}
              <div className="inv-inspector-actions">
                {(isMaster || selectedItem.author_role === 'player') && <button className="inv-button inv-button--primary" type="button" disabled={busy} onClick={() => void saveSelectedItem()}>SALVAR</button>}
                {(isMaster || selectedItem.author_role === 'player') && <button className="inv-button inv-button--danger" type="button" onClick={() => void deleteSelection()}>EXCLUIR</button>}
              </div>
            </>}
          <p className="inv-author-note">Criado por {selectedItem.author_role === 'master' ? 'mestre' : 'participante'} · {new Date(selectedItem.created_at).toLocaleString('pt-BR')}</p>
        </section>}

        {!selectedItem && !selectedWire && <section className="inv-inspector-section">
          <p className="inv-section-kicker">ITEM.INV</p>
          <h2>Selecione um item</h2>
          <p className="inv-muted">Clique numa nota, imagem ou pista para abrir seus detalhes nesta barra lateral.</p>
        </section>}

        {isMaster && <section className="inv-inspector-section">
          <p className="inv-section-kicker">ACESSO AO MURAL</p>
          <h2>Solicitações pendentes {requests.length > 0 && <span className="inv-count">{requests.length}</span>}</h2>
          {requests.length === 0 ? <p className="inv-muted">Nenhuma solicitação pendente.</p> : <ul className="inv-request-list">{requests.map((request) => <li key={request.id}>
            <div><strong>{request.requested_name}</strong><small>Solicitou vínculo em {new Date(request.created_at).toLocaleString('pt-BR')}</small></div>
            <div className="inv-inspector-actions"><button className="inv-button inv-button--primary" type="button" disabled={busy} onClick={() => void resolveRequest(request, true)}>APROVAR</button><button className="inv-button inv-button--danger" type="button" disabled={busy} onClick={() => void resolveRequest(request, false)}>RECUSAR</button></div>
          </li>)}</ul>}
          <p className="inv-section-kicker inv-roster-kicker">PERSONAGENS CONECTADOS</p>
          {devices.length === 0 ? <p className="inv-muted">Nenhum dispositivo aprovado.</p> : <ul className="inv-device-list">{devices.map((device) => <li key={device.id}>
            <i className={onlineMembers.has(device.member_id) ? 'is-online' : ''} />
            <div><strong>{device.character_name}</strong><small>{device.player_name} · {onlineMembers.has(device.member_id) ? 'ONLINE' : 'OFFLINE'}{device.is_blocked ? ' · BLOQUEADO' : ''}</small></div>
            <button type="button" onClick={() => void removeDevice(device)} aria-label={`Revogar dispositivo de ${device.player_name}`}>REVOGAR</button>
          </li>)}</ul>}
          <p className="inv-privacy-note">Convites e participações gerais continuam em CAMPAIGN.SYS / SETTINGS.SYS. Revogar aqui afeta apenas este módulo.</p>
        </section>}

        {!isMaster && <section className="inv-inspector-section">
          <p className="inv-section-kicker">MODO DE USO</p>
          <h2>Quadro colaborativo</h2>
          <ul className="inv-help-list"><li>Arraste itens para movê-los; redimensione pela alça. O texto e a imagem acompanham o tamanho.</li><li>Em Linha.inv, escolha a cor, pressione CRIAR FIO e clique no item de origem e depois no destino.</li><li>Use o botão MOVER QUADRO ou pressione Shift para alternar o arraste do quadro.</li><li>Itens do mestre podem ser movidos, mas não editados ou removidos.</li></ul>
        </section>}
      </aside>
    </div>}
  </section>
}
