import { describe, expect, it } from 'vitest'
import { describePersonalPdfError, validatePersonalPdf } from './personal-pdfs'

describe('validatePersonalPdf', () => {
  it('accepts a PDF file with a valid signature', async () => {
    const file = new File(['%PDF-1.7\n'], 'crew-record.pdf', { type: 'application/pdf' })
    await expect(validatePersonalPdf(file)).resolves.toBeUndefined()
  })

  it('rejects a file that has a PDF extension but is not a PDF', async () => {
    const file = new File(['not a PDF'], 'crew-record.pdf', { type: 'application/pdf' })
    await expect(validatePersonalPdf(file)).rejects.toThrow('não contém a assinatura de um PDF válido')
  })

  it('rejects a file with a non-PDF extension', async () => {
    const file = new File(['%PDF-1.7\n'], 'crew-record.txt', { type: 'application/pdf' })
    await expect(validatePersonalPdf(file)).rejects.toThrow('extensão .pdf')
  })
})

describe('describePersonalPdfError', () => {
  it('explains authorization errors from PostgREST or Storage', () => {
    expect(describePersonalPdfError({
      message: 'new row violates row-level security policy',
      code: '42501',
    })).toContain('O Supabase negou o acesso')
  })

  it('preserves useful messages from plain API error objects', () => {
    expect(describePersonalPdfError({
      message: 'Object not found',
      statusCode: '404',
    })).toContain('não foi encontrado no bucket privado')
  })

  it('does not hide unfamiliar API errors behind a success-shaped fallback', () => {
    expect(describePersonalPdfError({
      message: 'Invalid signature',
      code: 'PDF_INVALID',
    })).toBe('Invalid signature')
  })
})
