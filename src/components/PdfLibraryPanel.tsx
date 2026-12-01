import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deletePersonalPdf,
  describePersonalPdfError,
  getPersonalPdfUrl,
  getPersonalPdfs,
  logPersonalPdfError,
  replacePersonalPdf,
  uploadPersonalPdf,
  type PersonalPdf,
} from '../lib/personal-pdfs'
import { PdfReader } from './PdfReader'

type PdfLibraryPanelProps = {
  ownerMemberId: string | null
  identityName: string
}

export function PdfLibraryPanel({ ownerMemberId, identityName }: PdfLibraryPanelProps) {
  const [files, setFiles] = useState<PersonalPdf[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reader, setReader] = useState<{ file: PersonalPdf; url: string } | null>(null)
  const uploadInput = useRef<HTMLInputElement>(null)

  const reload = useCallback(async () => {
    setFiles(await getPersonalPdfs(ownerMemberId))
  }, [ownerMemberId])

  useEffect(() => {
    let active = true
    void getPersonalPdfs(ownerMemberId)
      .then((result) => { if (active) setFiles(result) })
      .catch((cause: unknown) => {
        if (!active) return
        logPersonalPdfError('carregar a biblioteca', cause)
        setError(describePersonalPdfError(cause))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [ownerMemberId])

  async function handleUpload(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      await uploadPersonalPdf(file, ownerMemberId)
      await reload()
    } catch (cause) {
      logPersonalPdfError('enviar', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
      if (uploadInput.current) uploadInput.current.value = ''
    }
  }

  async function handleReplace(current: PersonalPdf, file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      await replacePersonalPdf(current, file, ownerMemberId)
      await reload()
    } catch (cause) {
      logPersonalPdfError('substituir', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(file: PersonalPdf) {
    if (!window.confirm(`Excluir ${file.file_name} da sua biblioteca PDF.SYS?`)) return
    setBusy(true)
    setError('')
    try {
      await deletePersonalPdf(file)
      await reload()
    } catch (cause) {
      logPersonalPdfError('excluir', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
    }
  }

  async function openPdf(file: PersonalPdf) {
    setBusy(true)
    setError('')
    try {
      setReader({ file, url: await getPersonalPdfUrl(file) })
    } catch (cause) {
      logPersonalPdfError('abrir', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
    }
  }

  return <section className="personal-pdf-library">
    <div className="panel-title">
      <div>
        <p className="eyebrow">PDF.SYS // BIBLIOTECA PRIVADA</p>
        <h1>Documentos de {identityName}</h1>
        <p className="panel-subtitle">Seus PDFs ficam vinculados somente a esta identidade. Alterações no leitor são salvas localmente como cópia.</p>
      </div>
      <div className="editorial-actions">
        <input
          ref={uploadInput}
          className="personal-pdf-input"
          type="file"
          accept="application/pdf,.pdf"
          aria-label="Selecionar PDF para adicionar"
          disabled={busy}
          onChange={(event) => void handleUpload(event.currentTarget.files?.[0])}
        />
        <button className="primary-button" type="button" disabled={busy} onClick={() => uploadInput.current?.click()}>
          {busy ? 'PROCESSANDO…' : '＋ ADICIONAR PDF'}
        </button>
      </div>
    </div>
    {error && <p className="config-error" role="alert">{error}</p>}
    {loading ? <div className="empty-state"><p>SINCRONIZANDO PDF.SYS…</p></div>
      : files.length ? <div className="personal-pdf-list">
        {files.map((file) => <article className="personal-pdf-row" key={file.id}>
          <div className="personal-pdf-details">
            <span className="eyebrow">PDF // {(file.byte_size / 1024 / 1024).toFixed(1)} MB</span>
            <h2>{file.file_name}</h2>
            <p>ADICIONADO {new Date(file.uploaded_at).toLocaleString('pt-BR')}</p>
          </div>
          <div className="personal-pdf-actions">
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void openPdf(file)}>ABRIR</button>
            <label className="secondary-button personal-pdf-replace">
              SUBSTITUIR
              <input
                type="file"
                accept="application/pdf,.pdf"
                aria-label={`Substituir ${file.file_name}`}
                disabled={busy}
                  onChange={(event) => {
                    const replacement = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    void handleReplace(file, replacement)
                  }}
              />
            </label>
            <button className="danger-button" type="button" disabled={busy} onClick={() => void handleDelete(file)}>EXCLUIR</button>
          </div>
        </article>)}
      </div> : <div className="empty-state">
        <h2>Nenhum documento nesta identidade</h2>
        <p>Adicione um PDF para visualizar e preencher formulários AcroForm nesta biblioteca privada.</p>
      </div>}
    {reader && <PdfReader url={reader.url} name={reader.file.file_name} onClose={() => setReader(null)} />}
  </section>
}
