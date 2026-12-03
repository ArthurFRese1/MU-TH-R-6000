import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import {
  deletePersonalPdf,
  getPersonalPdfBlob,
  getPersonalPdfs,
  replacePersonalPdf,
  uploadPersonalPdf,
  validatePersonalPdf,
} from './personal-pdfs'

function makePdf(name: string, content = '%PDF-1.7\nsample'): File {
  return new File([content], name, { type: 'application/pdf' })
}

describe('validatePersonalPdf', () => {
  it('accepts a PDF file with a valid signature', async () => {
    await expect(validatePersonalPdf(makePdf('crew-record.pdf'))).resolves.toBeUndefined()
  })

  it('rejects a file that has a PDF extension but is not a PDF', async () => {
    await expect(validatePersonalPdf(makePdf('crew-record.pdf', 'not a PDF')))
      .rejects.toThrow('não contém a assinatura de um PDF válido')
  })

  it('rejects a file with a non-PDF extension', async () => {
    await expect(validatePersonalPdf(makePdf('crew-record.txt')))
      .rejects.toThrow('extensão .pdf')
  })
})

describe('local PDF library', () => {
  it('persists PDF contents in IndexedDB and keeps identity libraries separate', async () => {
    const identityA = `master:${crypto.randomUUID()}`
    const identityB = `player:${crypto.randomUUID()}`
    const pdfA = await uploadPersonalPdf(makePdf('captains-log.pdf', '%PDF-1.7\nA'), identityA)
    const pdfB = await uploadPersonalPdf(makePdf('crew-log.pdf', '%PDF-1.7\nB'), identityB)

    expect(await getPersonalPdfs(identityA)).toEqual([pdfA])
    expect(await getPersonalPdfs(identityB)).toEqual([pdfB])
    expect(await (await getPersonalPdfBlob(pdfA.id, identityA)).text()).toContain('\nA')
    await expect(getPersonalPdfBlob(pdfA.id, identityB))
      .rejects.toThrow('não foi encontrado na biblioteca local desta identidade')
  })

  it('replaces and deletes a PDF only in the matching local identity', async () => {
    const identity = `player:${crypto.randomUUID()}`
    const file = await uploadPersonalPdf(makePdf('old.pdf'), identity)
    await expect(deletePersonalPdf(file, `other:${crypto.randomUUID()}`))
      .rejects.toThrow('não foi encontrado na biblioteca local desta identidade')

    await replacePersonalPdf(file, makePdf('updated.pdf', '%PDF-1.7\nupdated'), identity)
    const [updated] = await getPersonalPdfs(identity)
    expect(updated.id).toBe(file.id)
    expect(updated.file_name).toBe('updated.pdf')
    expect(await (await getPersonalPdfBlob(file.id, identity)).text()).toContain('updated')

    await deletePersonalPdf(updated, identity)
    await expect(getPersonalPdfBlob(file.id, identity))
      .rejects.toThrow('não foi encontrado na biblioteca local desta identidade')
  })
})
