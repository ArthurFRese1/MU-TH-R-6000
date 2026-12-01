import { supabase } from './supabase'

export type PersonalPdf = {
  id: string
  owner_member_id: string | null
  storage_path: string
  file_name: string
  mime_type: 'application/pdf'
  byte_size: number
  uploaded_at: string
}

const maxFileSize = 50 * 1024 * 1024
const bucketName = 'campaign-files'

function client() {
  if (!supabase) throw new Error('Supabase não está configurado neste ambiente.')
  return supabase
}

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

export async function getPersonalPdfs(ownerMemberId: string | null): Promise<PersonalPdf[]> {
  const db = client()
  const { data: authData, error: authError } = await db.auth.getUser()
  if (authError) throw authError
  if (!authData.user) throw new Error('Entre novamente para acessar sua biblioteca PDF.SYS.')

  let query = db.from('personal_pdfs')
    .select('id,owner_member_id,storage_path,file_name,mime_type,byte_size,uploaded_at')
    .eq('owner_user_id', authData.user.id)
  query = ownerMemberId ? query.eq('owner_member_id', ownerMemberId) : query.is('owner_member_id', null)

  const { data, error } = await query.order('uploaded_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as PersonalPdf[]
}

export async function uploadPersonalPdf(file: File, ownerMemberId: string | null): Promise<PersonalPdf> {
  await validatePersonalPdf(file)
  const db = client()
  const { data: authData, error: authError } = await db.auth.getUser()
  if (authError) throw authError
  if (!authData.user) throw new Error('Entre novamente para enviar um PDF.')

  const path = `personal-pdfs/${authData.user.id}/${ownerMemberId ?? 'master'}/${crypto.randomUUID()}-${safeFileName(file.name)}`
  const { data: record, error: metadataError } = await db.from('personal_pdfs').insert({
    owner_user_id: authData.user.id,
    owner_member_id: ownerMemberId,
    storage_path: path,
    file_name: file.name,
    mime_type: 'application/pdf',
    byte_size: file.size,
  }).select('id,owner_member_id,storage_path,file_name,mime_type,byte_size,uploaded_at').single()
  if (metadataError) throw metadataError

  try {
    const { error: uploadError } = await db.storage.from(bucketName).upload(path, file, {
      contentType: 'application/pdf',
      upsert: false,
    })
    if (uploadError) throw uploadError
    return record as PersonalPdf
  } catch (error) {
    const { error: storageCleanupError } = await db.storage.from(bucketName).remove([path])
    const { error: metadataCleanupError } = await db.from('personal_pdfs').delete().eq('id', record.id)
    if (storageCleanupError || metadataCleanupError) {
      const cleanupDetails = [storageCleanupError?.message, metadataCleanupError?.message].filter(Boolean).join('; ')
      throw new Error(`${describePersonalPdfError(error)} Não foi possível concluir a limpeza: ${cleanupDetails}`)
    }
    throw error
  }
}

export async function getPersonalPdfUrl(file: PersonalPdf): Promise<string> {
  const { data, error } = await client().storage.from(bucketName).createSignedUrl(file.storage_path, 3600)
  if (error) throw error
  return data.signedUrl
}

export async function deletePersonalPdf(file: PersonalPdf): Promise<void> {
  const db = client()
  const { error: storageError } = await db.storage.from(bucketName).remove([file.storage_path])
  if (storageError) throw storageError
  const { error: metadataError } = await db.from('personal_pdfs').delete().eq('id', file.id).select('id').single()
  if (metadataError) throw metadataError
}

export async function replacePersonalPdf(oldFile: PersonalPdf, replacement: File, ownerMemberId: string | null): Promise<void> {
  const newFile = await uploadPersonalPdf(replacement, ownerMemberId)
  try {
    await deletePersonalPdf(oldFile)
  } catch (error) {
    try {
      await deletePersonalPdf(newFile)
    } catch (cleanupError) {
      throw new Error(`${describePersonalPdfError(error)} A versão substituta também não pôde ser removida: ${describePersonalPdfError(cleanupError)}`)
    }
    throw error
  }
}

export function describePersonalPdfError(error: unknown): string {
  const fields = errorFields(error)
  const message = error instanceof Error
    ? error.message
    : typeof fields.message === 'string'
      ? fields.message
      : ''
  const code = typeof fields.code === 'string' ? fields.code : ''
  const statusValue = fields.status ?? fields.statusCode
  const status = typeof statusValue === 'number' || typeof statusValue === 'string' ? Number(statusValue) : NaN

  if (code === '42501' || status === 401 || status === 403) {
    return `O Supabase negou o acesso ao PDF. Confirme se a migration 015 foi aplicada e se a identidade ainda está ativa.${code ? ` (código ${code})` : ''}`
  }
  if (status === 404) {
    return 'O objeto PDF não foi encontrado no bucket privado. Os metadados e o Storage podem estar dessincronizados.'
  }
  if (message) return message
  if (code) return `Falha ao acessar o PDF no Supabase (código ${code}).`
  if (Number.isFinite(status)) return `Falha ao acessar o PDF no Supabase (HTTP ${status}).`
  return 'Não foi possível concluir a operação em PDF.SYS. Consulte o console para ver o diagnóstico.'
}

export function logPersonalPdfError(operation: string, error: unknown): void {
  const fields = errorFields(error)
  console.error(`[PDF.SYS] Falha ao ${operation}`, {
    message: error instanceof Error ? error.message : fields.message,
    code: fields.code,
    status: fields.status ?? fields.statusCode,
  })
}

function safeFileName(fileName: string) {
  return fileName.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'documento.pdf'
}

function errorFields(error: unknown): Record<string, unknown> {
  return typeof error === 'object' && error !== null ? error as Record<string, unknown> : {}
}
