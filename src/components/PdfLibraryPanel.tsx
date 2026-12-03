import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deletePersonalPdf,
  describePersonalPdfError,
  getPersonalPdfBlob,
  getPersonalPdfs,
  logPersonalPdfError,
  replacePersonalPdf,
  uploadPersonalPdf,
  type PersonalPdf,
} from '../lib/personal-pdfs'
import { PdfReader } from './PdfReader'

type PdfLibraryPanelProps = {
  identityKey: string
  identityName: string
}

export function PdfLibraryPanel({ identityKey, identityName }: PdfLibraryPanelProps) {
  const [files, setFiles] = useState<PersonalPdf[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reader, setReader] = useState<{ file: PersonalPdf; url: string } | null>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const readerUrlRef = useRef<string | null>(null)

  const reload = useCallback(async () => {
    setFiles(await getPersonalPdfs(identityKey))
  }, [identityKey])

  useEffect(() => {
    let active = true
    void getPersonalPdfs(identityKey)
      .then((result) => { if (active) setFiles(result) })
      .catch((cause: unknown) => {
        if (!active) return
        logPersonalPdfError('carregar a biblioteca local', cause)
        setError(describePersonalPdfError(cause))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [identityKey])

  useEffect(() => () => {
    if (readerUrlRef.current) URL.revokeObjectURL(readerUrlRef.current)
  }, [])

  async function handleUpload(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      await uploadPersonalPdf(file, identityKey)
      await reload()
    } catch (cause) {
      logPersonalPdfError('salvar PDF localmente', cause)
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
      await replacePersonalPdf(current, file, identityKey)
      await reload()
    } catch (cause) {
      logPersonalPdfError('substituir PDF local', cause)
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
      await deletePersonalPdf(file, identityKey)
      await reload()
    } catch (cause) {
      logPersonalPdfError('excluir PDF local', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
    }
  }

  async function openPdf(file: PersonalPdf) {
    setBusy(true)
    setError('')
    try {
      const content = await getPersonalPdfBlob(file.id, identityKey)
      const url = URL.createObjectURL(content)
      if (readerUrlRef.current) URL.revokeObjectURL(readerUrlRef.current)
      readerUrlRef.current = url
      setReader({ file, url })
    } catch (cause) {
      logPersonalPdfError('abrir PDF local', cause)
      setError(describePersonalPdfError(cause))
    } finally {
      setBusy(false)
    }
  }

  function closeReader() {
    if (readerUrlRef.current) URL.revokeObjectURL(readerUrlRef.current)
    readerUrlRef.current = null
    setReader(null)
  }

  return <section className="personal-pdf-library">
    <div className="panel-title">
      <div>
        <p className="eyebrow">PDF.SYS // BIBLIOTECA LOCAL</p>
        <h1>Documentos de {identityName}</h1>
        <p className="panel-subtitle">Os PDFs ficam apenas neste navegador e nesta identidade. Não são enviados nem sincronizados com outros dispositivos; qualquer pessoa com acesso a este perfil do navegador pode abri-los. Alterações no leitor podem ser salvas como cópia local.</p>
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
    {loading ? <div className="empty-state"><p>LENDO BIBLIOTECA LOCAL…</p></div>
      : files.length ? <div className="personal-pdf-list">
        {files.map((file) => <article className="personal-pdf-row" key={file.id}>
          <div className="personal-pdf-details">
            <span className="eyebrow">PDF LOCAL // {(file.byte_size / 1024 / 1024).toFixed(1)} MB</span>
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
        <h2>Nenhum documento salvo localmente nesta identidade</h2>
        <p>Adicione um PDF de até 50 MB para visualizar e preencher formulários AcroForm nesta biblioteca local.</p>
      </div>}
    {reader && <PdfReader url={reader.url} name={reader.file.file_name} identityKey={identityKey} onClose={closeReader} />}
  </section>
}
