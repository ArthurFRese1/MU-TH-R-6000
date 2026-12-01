import type { InvestigationItemKind } from './investigation'

const ITEM_KINDS: InvestigationItemKind[] = ['note', 'document', 'image', 'quote', 'lead', 'person']
const CATEGORY_COLORS = ['#a94442', '#c67d32', '#b49a36', '#5c7f54', '#536c86', '#765c84', '#76604d', '#777777']

export type InvestigationExport = {
  schema: 'muthr-investigation'
  version: 1
  title: string
  categories: Array<{ id: string; name: string; color: string }>
  items: Array<{
    id: string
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
  }>
  wires: Array<{
    id: string
    source_item_id: string
    target_item_id: string
    category_id: string | null
    label: string
    offset: number
    hidden: boolean
  }>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isFiniteNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function parseInvestigationExport(text: string): InvestigationExport {
  if (text.length > 5_000_000) throw new Error('O arquivo de investigação excede o limite de 5 MB.')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('O arquivo não contém JSON válido.')
  }
  if (!isRecord(value) || value.schema !== 'muthr-investigation' || value.version !== 1) {
    throw new Error('O formato ou a versão do arquivo de investigação não são compatíveis.')
  }
  if (typeof value.title !== 'string' || value.title.trim().length < 1 || value.title.trim().length > 120) {
    throw new Error('O nome do mural no arquivo não é válido.')
  }
  if (!Array.isArray(value.categories) || value.categories.length > 50
    || !Array.isArray(value.items) || value.items.length > 500
    || !Array.isArray(value.wires) || value.wires.length > 1000) {
    throw new Error('O arquivo contém uma quantidade inválida de categorias, itens ou fios.')
  }

  const categories = value.categories.map((row): InvestigationExport['categories'][number] => {
    if (!isRecord(row) || !isUuid(row.id) || typeof row.name !== 'string'
      || row.name.trim().length < 1 || row.name.trim().length > 60
      || typeof row.color !== 'string' || !CATEGORY_COLORS.includes(row.color)) {
      throw new Error('Uma categoria do arquivo não é válida.')
    }
    return { id: row.id, name: row.name.trim(), color: row.color }
  })
  const categoryIds = new Set(categories.map((category) => category.id))
  const items = value.items.map((row): InvestigationExport['items'][number] => {
    if (!isRecord(row) || !isUuid(row.id) || typeof row.item_kind !== 'string'
      || !ITEM_KINDS.includes(row.item_kind as InvestigationItemKind)
      || typeof row.title !== 'string' || row.title.length > 200
      || typeof row.content !== 'string' || row.content.length > 10000
      || !Array.isArray(row.tags) || row.tags.length > 20
      || !row.tags.every((tag) => typeof tag === 'string' && tag.length <= 40)
      || (row.storage_path !== null && typeof row.storage_path !== 'string')
      || typeof row.x !== 'number' || !Number.isFinite(row.x)
      || typeof row.y !== 'number' || !Number.isFinite(row.y)
      || !isFiniteNumber(row.width, 120, 1000) || !isFiniteNumber(row.height, 100, 700)
      || typeof row.hidden !== 'boolean') {
      throw new Error('Um item do arquivo não é válido.')
    }
    return {
      id: row.id,
      item_kind: row.item_kind as InvestigationItemKind,
      title: row.title,
      content: row.content,
      tags: row.tags as string[],
      storage_path: row.storage_path as string | null,
      x: row.x,
      y: row.y,
      width: row.width,
      height: row.height,
      hidden: row.hidden,
    }
  })
  const itemIds = new Set(items.map((item) => item.id))
  if (itemIds.size !== items.length) throw new Error('O arquivo contém itens duplicados.')

  const wires = value.wires.map((row): InvestigationExport['wires'][number] => {
    if (!isRecord(row) || !isUuid(row.id) || !isUuid(row.source_item_id) || !isUuid(row.target_item_id)
      || row.source_item_id === row.target_item_id
      || !itemIds.has(row.source_item_id) || !itemIds.has(row.target_item_id)
      || (row.category_id !== null && (!isUuid(row.category_id) || !categoryIds.has(row.category_id)))
      || typeof row.label !== 'string' || row.label.length > 240
      || !isFiniteNumber(row.offset, -300, 300) || typeof row.hidden !== 'boolean') {
      throw new Error('Um fio do arquivo referencia dados inválidos.')
    }
    return {
      id: row.id,
      source_item_id: row.source_item_id,
      target_item_id: row.target_item_id,
      category_id: row.category_id as string | null,
      label: row.label,
      offset: row.offset,
      hidden: row.hidden,
    }
  })

  return {
    schema: 'muthr-investigation',
    version: 1,
    title: value.title.trim(),
    categories,
    items,
    wires,
  }
}
