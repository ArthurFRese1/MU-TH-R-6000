import { pdfDiceSettingsStoreName, runLocalPdfTransaction } from './local-pdf-database'

export const pdfDiceTypes = ['D4', 'D6', 'D8', 'D10', 'D10%', 'D12', 'D20', 'D100'] as const
export const pdfDiceDisplayModes = ['list', 'sum', 'hybrid'] as const

export type PdfDiceType = (typeof pdfDiceTypes)[number]
export type PdfDiceDisplayMode = (typeof pdfDiceDisplayModes)[number]

export type PdfDiceEntry = {
  type: PdfDiceType
  quantity: number
}

export type PdfDiceTable = {
  id: string
  name: string
  dice: PdfDiceEntry[]
  modifier: number
}

export type PdfDiceSettings = {
  tables: PdfDiceTable[]
  selectedTableId: string | null
  displayMode: PdfDiceDisplayMode
}

export type PdfDiceRoll = {
  entries: Array<{ type: PdfDiceType; rolls: number[] }>
  subtotal: number
  modifier: number
  total: number
}

type StoredPdfDiceSettings = PdfDiceSettings & { identity_key: string }

const maxDiceQuantity = 100
const diceTypeSet = new Set<string>(pdfDiceTypes)

export function createDefaultPdfDiceSettings(): PdfDiceSettings {
  return { tables: [], selectedTableId: null, displayMode: 'hybrid' }
}

export function createPdfDiceTable(settings: PdfDiceSettings, rawName: string): PdfDiceSettings {
  const name = rawName.trim()
  if (!name) throw new Error('Informe um nome para a mesa.')
  const normalizedName = name.toLocaleLowerCase('pt-BR')
  if (settings.tables.some((table) => table.name.toLocaleLowerCase('pt-BR') === normalizedName)) {
    throw new Error('Já existe uma mesa com esse nome.')
  }

  const table: PdfDiceTable = {
    id: crypto.randomUUID(),
    name,
    dice: [],
    modifier: 0,
  }
  return { ...settings, tables: [...settings.tables, table], selectedTableId: table.id }
}

export function addPdfDie(
  settings: PdfDiceSettings,
  tableId: string,
  type: PdfDiceType,
): PdfDiceSettings {
  const table = settings.tables.find((candidate) => candidate.id === tableId)
  if (!table || table.dice.some((die) => die.type === type)) return settings
  return updateTable(settings, tableId, (current) => ({
    ...current,
    dice: [...current.dice, { type, quantity: 1 }],
  }))
}

export function updatePdfDieQuantity(
  settings: PdfDiceSettings,
  tableId: string,
  type: PdfDiceType,
  quantity: number,
): PdfDiceSettings {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxDiceQuantity) {
    throw new Error(`A quantidade de cada dado deve ser um inteiro entre 1 e ${maxDiceQuantity}.`)
  }
  return updateTable(settings, tableId, (table) => ({
    ...table,
    dice: table.dice.map((die) => die.type === type ? { ...die, quantity } : die),
  }))
}

export function removePdfDie(
  settings: PdfDiceSettings,
  tableId: string,
  type: PdfDiceType,
): PdfDiceSettings {
  return updateTable(settings, tableId, (table) => ({
    ...table,
    dice: table.dice.filter((die) => die.type !== type),
  }))
}

export function updatePdfDiceModifier(
  settings: PdfDiceSettings,
  tableId: string,
  modifier: number,
): PdfDiceSettings {
  if (!Number.isSafeInteger(modifier)) throw new Error('O modificador deve ser um número inteiro válido.')
  return updateTable(settings, tableId, (table) => ({ ...table, modifier }))
}

export function parsePdfDiceModifier(value: string): number {
  const trimmed = value.trim()
  if (!trimmed) return 0
  const modifier = Number(trimmed)
  if (!Number.isSafeInteger(modifier)) throw new Error('O modificador deve ser um número inteiro válido.')
  return modifier
}

export function formatPdfDiceResult(type: PdfDiceType, result: number): string {
  return type === 'D10%' ? String(result).padStart(2, '0') : String(result)
}

export function selectPdfDiceTable(settings: PdfDiceSettings, tableId: string): PdfDiceSettings {
  if (!settings.tables.some((table) => table.id === tableId)) return settings
  return { ...settings, selectedTableId: tableId }
}

export function setPdfDiceDisplayMode(
  settings: PdfDiceSettings,
  displayMode: PdfDiceDisplayMode,
): PdfDiceSettings {
  return { ...settings, displayMode }
}

export function rollPdfDiceTable(table: PdfDiceTable): PdfDiceRoll {
  if (table.dice.length === 0) throw new Error('Adicione ao menos um tipo de dado antes de rolar.')
  if (!Number.isSafeInteger(table.modifier)) throw new Error('O modificador deve ser um número inteiro válido.')

  const entries = table.dice.map(({ type, quantity }) => {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxDiceQuantity) {
      throw new Error(`A quantidade de ${type} deve ser um inteiro entre 1 e ${maxDiceQuantity}.`)
    }
    return {
      type,
      rolls: Array.from({ length: quantity }, () => {
        if (type === 'D10%') return randomInteger(10) * 10
        const sides = type === 'D100' ? 100 : Number(type.slice(1))
        return randomInteger(sides) + 1
      }),
    }
  })
  const subtotal = entries.reduce(
    (total, entry) => total + entry.rolls.reduce((sum, result) => sum + result, 0),
    0,
  )

  return { entries, subtotal, modifier: table.modifier, total: subtotal + table.modifier }
}

export async function getPdfDiceSettings(identityKey: string): Promise<PdfDiceSettings> {
  const record = await runLocalPdfTransaction<StoredPdfDiceSettings | undefined>(
    pdfDiceSettingsStoreName,
    'readonly',
    (store, setResult) => {
      const request = store.get(identityKey) as IDBRequest<StoredPdfDiceSettings | undefined>
      request.onsuccess = () => setResult(request.result)
    },
  )
  return normalizeSettings(record)
}

export async function savePdfDiceSettings(identityKey: string, settings: PdfDiceSettings): Promise<void> {
  if (!identityKey) throw new Error('Não foi possível identificar esta biblioteca local.')
  const record: StoredPdfDiceSettings = { ...normalizeSettings(settings), identity_key: identityKey }
  await runLocalPdfTransaction<void>(pdfDiceSettingsStoreName, 'readwrite', (store, setResult) => {
    const request = store.put(record)
    request.onsuccess = () => setResult(undefined)
  })
}

function updateTable(
  settings: PdfDiceSettings,
  tableId: string,
  update: (table: PdfDiceTable) => PdfDiceTable,
): PdfDiceSettings {
  if (!settings.tables.some((table) => table.id === tableId)) return settings
  return {
    ...settings,
    tables: settings.tables.map((table) => table.id === tableId ? update(table) : table),
  }
}

function randomInteger(maxExclusive: number): number {
  const range = 0x100000000
  const limit = range - (range % maxExclusive)
  const value = new Uint32Array(1)
  do {
    crypto.getRandomValues(value)
  } while (value[0] >= limit)
  return value[0] % maxExclusive
}

function normalizeSettings(value: unknown): PdfDiceSettings {
  const raw = value && typeof value === 'object' ? value as Partial<PdfDiceSettings> : {}
  const tables: PdfDiceTable[] = []
  const ids = new Set<string>()
  const names = new Set<string>()

  if (Array.isArray(raw.tables)) {
    for (const candidate of raw.tables) {
      if (!candidate || typeof candidate !== 'object') continue
      const table = candidate as Partial<PdfDiceTable>
      const id = typeof table.id === 'string' ? table.id : ''
      const name = typeof table.name === 'string' ? table.name.trim() : ''
      const normalizedName = name.toLocaleLowerCase('pt-BR')
      if (!id || !name || ids.has(id) || names.has(normalizedName)) continue
      const dice: PdfDiceEntry[] = []
      const types = new Set<string>()
      if (Array.isArray(table.dice)) {
        for (const candidateDie of table.dice) {
          if (!candidateDie || typeof candidateDie !== 'object') continue
          const die = candidateDie as Partial<PdfDiceEntry>
          if (typeof die.type !== 'string' || !diceTypeSet.has(die.type) || types.has(die.type)) continue
          if (!Number.isInteger(die.quantity) || (die.quantity as number) < 1 || (die.quantity as number) > maxDiceQuantity) continue
          dice.push({ type: die.type as PdfDiceType, quantity: die.quantity as number })
          types.add(die.type)
        }
      }
      tables.push({
        id,
        name,
        dice,
        modifier: Number.isSafeInteger(table.modifier) ? table.modifier as number : 0,
      })
      ids.add(id)
      names.add(normalizedName)
    }
  }

  const selectedTableId = typeof raw.selectedTableId === 'string'
    && tables.some((table) => table.id === raw.selectedTableId)
    ? raw.selectedTableId
    : tables[0]?.id ?? null
  const displayMode = pdfDiceDisplayModes.includes(raw.displayMode as PdfDiceDisplayMode)
    ? raw.displayMode as PdfDiceDisplayMode
    : 'hybrid'
  return { tables, selectedTableId, displayMode }
}
