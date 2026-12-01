import { describe, expect, it } from 'vitest'
import { parseInvestigationExport } from './investigation-format'

const itemId = '20dd89ef-1fe5-4db4-bafe-66196b6a1e22'
const otherItemId = '412a6af3-bfa5-44bc-9c2a-0c1fe4671f3a'
const categoryId = '5c377031-1c49-43b0-a6f1-50e30bd4b0d1'

const validExport = {
  schema: 'muthr-investigation',
  version: 1,
  title: 'Arquivo de caso',
  categories: [{ id: categoryId, name: 'Evidência', color: '#a94442' }],
  items: [
    { id: itemId, item_kind: 'note', title: 'Registro', content: 'Texto', tags: [], storage_path: null, x: 180, y: 160, width: 280, height: 190, hidden: false },
    { id: otherItemId, item_kind: 'lead', title: 'Pista', content: '', tags: [], storage_path: null, x: 500, y: 200, width: 280, height: 190, hidden: false },
  ],
  wires: [{ id: '36a81a43-10fc-4221-9778-bba97b2933d6', source_item_id: itemId, target_item_id: otherItemId, category_id: categoryId, label: 'Conexão', offset: 0, hidden: false }],
}

describe('parseInvestigationExport', () => {
  it('accepts a valid board export with linked items and categories', () => {
    const parsed = parseInvestigationExport(JSON.stringify(validExport))
    expect(parsed.title).toBe('Arquivo de caso')
    expect(parsed.items).toHaveLength(2)
    expect(parsed.items[0].title).toBe('Registro')
    expect(parsed.wires[0].category_id).toBe(categoryId)
  })

  it('rejects invalid formats before any database operation', () => {
    expect(() => parseInvestigationExport('{"schema":"other","version":1}')).toThrow('formato ou a versão')
  })

  it('rejects wires that point outside the imported board', () => {
    const invalid = structuredClone(validExport)
    invalid.wires[0].target_item_id = '5c377031-1c49-43b0-a6f1-50e30bd4b0d1'
    expect(() => parseInvestigationExport(JSON.stringify(invalid))).toThrow('Um fio do arquivo')
  })

  it('accepts item positions outside the old canvas bounds', () => {
    const extended = structuredClone(validExport)
    extended.items[0].x = -50000
    extended.items[0].y = 120000
    expect(parseInvestigationExport(JSON.stringify(extended)).items[0]).toMatchObject({ x: -50000, y: 120000 })
  })

  it('rejects invalid positions and oversized imports', () => {
    const invalid = structuredClone(validExport)
    invalid.items[0].x = Number.NaN
    expect(() => parseInvestigationExport(JSON.stringify(invalid))).toThrow('Um item do arquivo')
    expect(() => parseInvestigationExport(' '.repeat(5_000_001))).toThrow('excede o limite')
  })
})
