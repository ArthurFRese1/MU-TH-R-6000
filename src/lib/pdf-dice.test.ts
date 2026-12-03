import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getPersonalPdfBlob, getPersonalPdfs, uploadPersonalPdf } from './personal-pdfs'
import {
  addPdfDie,
  createDefaultPdfDiceSettings,
  createPdfDiceTable,
  formatPdfDiceResult,
  getPdfDiceSettings,
  parsePdfDiceModifier,
  pdfDiceTypes,
  removePdfDie,
  rollPdfDiceTable,
  savePdfDiceSettings,
  selectPdfDiceTable,
  setPdfDiceDisplayMode,
  updatePdfDieQuantity,
  updatePdfDiceModifier,
} from './pdf-dice'

function createTable(settings = createDefaultPdfDiceSettings(), name = 'Mesa principal') {
  const updated = createPdfDiceTable(settings, name)
  return { settings: updated, table: updated.tables[updated.tables.length - 1] }
}

describe('PDF.SYS dice table settings', () => {
  it('creates named tables and rejects blank or duplicate names', () => {
    const { settings } = createTable()
    expect(() => createPdfDiceTable(settings, '  ')).toThrow('Informe um nome')
    expect(() => createPdfDiceTable(settings, 'MESA PRINCIPAL')).toThrow('Já existe uma mesa')
    expect(createPdfDiceTable(settings, 'Mesa alternativa').tables).toHaveLength(2)
  })

  it('adds each die type once and keeps quantity and modifier isolated by table', () => {
    const first = createTable()
    const second = createTable(first.settings, 'Mesa secundária')
    const withDice = addPdfDie(second.settings, first.table.id, 'D6')
    const duplicate = addPdfDie(withDice, first.table.id, 'D6')
    expect(duplicate).toBe(withDice)
    expect(duplicate.tables[0].dice).toEqual([{ type: 'D6', quantity: 1 }])

    const configured = updatePdfDieQuantity(duplicate, first.table.id, 'D6', 3)
    const modified = updatePdfDiceModifier(configured, first.table.id, 2)
    expect(modified.tables[0]).toMatchObject({ modifier: 2, dice: [{ type: 'D6', quantity: 3 }] })
    expect(modified.tables[1]).toMatchObject({ modifier: 0, dice: [] })
  })

  it('removes only the requested die and rejects invalid quantities', () => {
    const { settings, table } = createTable()
    const configured = addPdfDie(addPdfDie(settings, table.id, 'D4'), table.id, 'D20')
    const removed = removePdfDie(configured, table.id, 'D4')
    expect(removed.tables[0].dice.map((die) => die.type)).toEqual(['D20'])
    expect(() => updatePdfDieQuantity(configured, table.id, 'D20', 0)).toThrow('inteiro entre 1 e 100')
    expect(() => updatePdfDieQuantity(configured, table.id, 'D20', 101)).toThrow('inteiro entre 1 e 100')
  })

  it('treats a blank modifier as zero and accepts positive and negative integers', () => {
    expect(parsePdfDiceModifier('')).toBe(0)
    expect(parsePdfDiceModifier('  ')).toBe(0)
    expect(parsePdfDiceModifier('4')).toBe(4)
    expect(parsePdfDiceModifier('-3')).toBe(-3)
    expect(() => parsePdfDiceModifier('1.5')).toThrow('número inteiro válido')
  })

  it('formats D10% values with two digits, including zero', () => {
    expect(formatPdfDiceResult('D10%', 0)).toBe('00')
    expect(formatPdfDiceResult('D10%', 10)).toBe('10')
    expect(formatPdfDiceResult('D10%', 90)).toBe('90')
    expect(formatPdfDiceResult('D100', 100)).toBe('100')
  })

  it('rolls every configured die within its range and applies the modifier to the total', () => {
    const { settings, table } = createTable()
    const configured = pdfDiceTypes.reduce(
      (current, type) => addPdfDie(current, table.id, type),
      settings,
    )
    let updated = configured
    for (const type of pdfDiceTypes) updated = updatePdfDieQuantity(updated, table.id, type, 2)
    updated = updatePdfDiceModifier(updated, table.id, -4)
    const configuredTable = updated.tables[0]
    const result = rollPdfDiceTable(configuredTable)

    expect(result.entries).toHaveLength(pdfDiceTypes.length)
    for (const entry of result.entries) {
      expect(entry.rolls).toHaveLength(2)
      for (const value of entry.rolls) {
        if (entry.type === 'D10%') expect([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]).toContain(value)
        else {
          const sides = entry.type === 'D100' ? 100 : Number(entry.type.slice(1))
          expect(value).toBeGreaterThanOrEqual(1)
          expect(value).toBeLessThanOrEqual(sides)
        }
      }
    }
    expect(result.total).toBe(result.subtotal - 4)
  })

  it('keeps the display format global across tables and persists settings locally', async () => {
    const identityKey = `dice-test:${crypto.randomUUID()}`
    const first = createTable()
    const second = createTable(first.settings, 'Mesa secundária')
    const withDice = addPdfDie(first.settings, first.table.id, 'D8')
    const selectedSecond = selectPdfDiceTable(withDice, second.table.id)
    const configured = setPdfDiceDisplayMode(selectedSecond, 'sum')
    await savePdfDiceSettings(identityKey, configured)

    const restored = await getPdfDiceSettings(identityKey)
    expect(restored).toEqual(configured)
    expect(selectPdfDiceTable(restored, first.table.id).displayMode).toBe('sum')
    expect(await getPdfDiceSettings(`${identityKey}:other`)).toEqual(createDefaultPdfDiceSettings())
  })

  it('stores dice settings separately without changing existing PDF content', async () => {
    const identityKey = `shared-db-test:${crypto.randomUUID()}`
    const file = new File(['%PDF-1.7\noriginal-content'], 'sample.pdf', { type: 'application/pdf' })
    const { settings, table } = createTable()
    await uploadPersonalPdf(file, identityKey)
    await savePdfDiceSettings(identityKey, addPdfDie(settings, table.id, 'D6'))
    const [storedPdf] = await getPersonalPdfs(identityKey)

    expect(await (await getPersonalPdfBlob(storedPdf.id, identityKey)).text()).toContain('original-content')
    expect((await getPdfDiceSettings(identityKey)).tables[0].dice).toEqual([{ type: 'D6', quantity: 1 }])
  })
})
