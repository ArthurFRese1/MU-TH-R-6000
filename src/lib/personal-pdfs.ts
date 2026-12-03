import { personalPdfsStoreName, runLocalPdfTransaction } from './local-pdf-database'

export type PersonalPdf = {
  id: string
  identity_key: string
  file_name: string
  mime_type: 'application/pdf'
  byte_size: number
  uploaded_at: string
}

type StoredPersonalPdf = PersonalPdf & { content: Blob }

const maxFileSize = 50 * 1024 * 1024

export async function validatePersonalPdf(file: File): Promise<void> {
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Selecione um arquivo com extensão .pdf.')
  }
  if (file.size < 1 || file.size > maxFileSize) {
    throw new Error('O PDF deve ter entre 1 byte e 50 MB.')
  }
  if (file.type && file.type !== 'application/pdf') {
    throw new Error('O arquivo selecionado não está identificado como PDF.')
  }
  const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer())
  if (!header.includes('%PDF-')) {
    throw new Error('O arquivo selecionado não contém a assinatura de um PDF válido.')
  }
}

export async function getPersonalPdfs(identityKey: string): Promise<PersonalPdf[]> {
  const records = await runLocalPdfTransaction<StoredPersonalPdf[]>(personalPdfsStoreName, 'readonly', (store, setResult) => {
    const request = store.index('by_identity').getAll(identityKey) as IDBRequest<StoredPersonalPdf[]>
    request.onsuccess = () => setResult(request.result)
  })
  return records
    .sort((left, right) => right.uploaded_at.localeCompare(left.uploaded_at))
    .map(({ content: _content, ...metadata }) => metadata)
}

export async function uploadPersonalPdf(file: File, identityKey: string): Promise<PersonalPdf> {
  await validatePersonalPdf(file)
  const record: StoredPersonalPdf = {
    id: crypto.randomUUID(),
    identity_key: identityKey,
    file_name: file.name,
    mime_type: 'application/pdf',
    byte_size: file.size,
    uploaded_at: new Date().toISOString(),
    content: file,
  }
  await runLocalPdfTransaction<void>(personalPdfsStoreName, 'readwrite', (store, setResult) => {
    const request = store.add(record)
    request.onsuccess = () => setResult(undefined)
  })
  const { content: _content, ...metadata } = record
  return metadata
}

export async function getPersonalPdfBlob(fileId: string, identityKey: string): Promise<Blob> {
  const record = await runLocalPdfTransaction<StoredPersonalPdf | undefined>(personalPdfsStoreName, 'readonly', (store, setResult) => {
    const request = store.get(fileId) as IDBRequest<StoredPersonalPdf | undefined>
    request.onsuccess = () => setResult(request.result)
  })
  if (!record || record.identity_key !== identityKey) {
    throw new Error('Este PDF não foi encontrado na biblioteca local desta identidade.')
  }
  return record.content
}

export async function deletePersonalPdf(file: PersonalPdf, identityKey: string): Promise<void> {
  const deleted = await runLocalPdfTransaction<boolean>(personalPdfsStoreName, 'readwrite', (store, setResult) => {
    const request = store.get(file.id) as IDBRequest<StoredPersonalPdf | undefined>
    request.onsuccess = () => {
      const record = request.result
      if (!record || record.identity_key !== identityKey) {
        setResult(false)
        return
      }
      const deletion = store.delete(file.id)
      deletion.onsuccess = () => setResult(true)
    }
  })
  if (!deleted) throw new Error('Este PDF não foi encontrado na biblioteca local desta identidade.')
}

export async function replacePersonalPdf(
  current: PersonalPdf,
  replacement: File,
  identityKey: string,
): Promise<void> {
  await validatePersonalPdf(replacement)
  const updated = await runLocalPdfTransaction<boolean>(personalPdfsStoreName, 'readwrite', (store, setResult) => {
    const request = store.get(current.id) as IDBRequest<StoredPersonalPdf | undefined>
    request.onsuccess = () => {
      const existing = request.result
      if (!existing || existing.identity_key !== identityKey) {
        setResult(false)
        return
      }
      const updated: StoredPersonalPdf = {
        ...existing,
        file_name: replacement.name,
        byte_size: replacement.size,
        uploaded_at: new Date().toISOString(),
        content: replacement,
      }
      const update = store.put(updated)
      update.onsuccess = () => setResult(true)
    }
  })
  if (!updated) throw new Error('Este PDF não foi encontrado na biblioteca local desta identidade.')
}

export function describePersonalPdfError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'O navegador ficou sem espaço para guardar este PDF. Libere espaço no dispositivo ou remova PDFs antigos e tente novamente.'
  }
  if (error instanceof DOMException && error.name === 'SecurityError') {
    return 'O navegador bloqueou o armazenamento local. Verifique as permissões de dados do site e tente novamente.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'Não foi possível concluir a operação na biblioteca PDF local.'
}

export function logPersonalPdfError(operation: string, error: unknown): void {
  console.error(`[PDF.SYS local] Falha ao ${operation}`, {
    message: error instanceof Error ? error.message : undefined,
    name: error instanceof DOMException ? error.name : undefined,
  })
}
