import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } from 'pdf-lib'
import { PdfDiceSidebar } from './PdfDiceSidebar'
import 'pdfjs-dist/web/pdf_viewer.css'
import './PdfReader.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
;(globalThis as unknown as Record<string, unknown>).pdfjsLib = pdfjsLib

type PdfReaderProps = {
  url: string
  name: string
  identityKey: string
  onClose: () => void
}

type ViewerState = {
  pdfDocument: pdfjsLib.PDFDocumentProxy
  pdfViewer: InstanceType<typeof import('pdfjs-dist/web/pdf_viewer.mjs').PDFViewer>
  eventBus: InstanceType<typeof import('pdfjs-dist/web/pdf_viewer.mjs').EventBus>
}

const baseAssetUrl = (path: string) => `${import.meta.env.BASE_URL}${path}`.replace(/\/{2,}/g, '/')

export function PdfReader({ url, name, identityKey, onClose }: PdfReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const viewerState = useRef<ViewerState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState('SEM ALTERAÇÕES')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [scale, setScale] = useState(1)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [searchCount, setSearchCount] = useState('')
  const [highlightFields, setHighlightFields] = useState(true)
  const [closePrompt, setClosePrompt] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    let disposed = false
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null

    async function openPdf() {
      if (!containerRef.current || !viewerRef.current) return
      setLoading(true)
      setError('')
      try {
        const viewerModule = await import('pdfjs-dist/web/pdf_viewer.mjs')
        if (disposed) return
        const eventBus = new viewerModule.EventBus()
        const linkService = new viewerModule.PDFLinkService({ eventBus })
        const findController = new viewerModule.PDFFindController({ eventBus, linkService })
        const pdfViewer = new viewerModule.PDFViewer({
          container: containerRef.current,
          viewer: viewerRef.current,
          eventBus,
          linkService,
          findController,
          textLayerMode: 1,
          annotationMode: 2,
          annotationEditorMode: -1,
          imageResourcesPath: baseAssetUrl('pdfjs/images/'),
        })
        linkService.setViewer(pdfViewer)

        loadingTask = pdfjsLib.getDocument({
          url,
          cMapUrl: baseAssetUrl('pdfjs/cmaps/'),
          cMapPacked: true,
          standardFontDataUrl: baseAssetUrl('pdfjs/standard_fonts/'),
          isEvalSupported: false,
          enableXfa: false,
        })
        loadingTask.onPassword = (_updatePassword: (password: string) => void, reason: number) => {
          setError(reason === 2
            ? 'A senha informada não é válida. PDFs protegidos não podem ser editados.'
            : 'Este PDF está protegido por senha e foi aberto em modo somente leitura.')
          void loadingTask?.destroy()
        }
        const pdfDocument = await loadingTask.promise
        if (disposed) return
        pdfViewer.setDocument(pdfDocument)
        linkService.setDocument(pdfDocument)
        viewerState.current = { pdfDocument, pdfViewer, eventBus }
        setPages(pdfDocument.numPages)
        setScale(pdfViewer.currentScale)

        eventBus.on('pagechanging', (event: { pageNumber: number }) => setPage(event.pageNumber))
        eventBus.on('scalechanging', (event: { scale: number }) => setScale(event.scale))
        eventBus.on('updatefindmatchescount', (event: { matchesCount?: { total: number } }) => {
          setSearchCount(`${event.matchesCount?.total ?? 0} resultado(s)`)
        })

        const markDirty = (event: Event) => {
          const target = event.target as HTMLElement | null
          if (!target?.closest('.annotationLayer')) return
          setDirty(true)
          setSaveStatus('ALTERAÇÕES NÃO SALVAS')
        }
        containerRef.current.addEventListener('input', markDirty, true)
        containerRef.current.addEventListener('change', markDirty, true)
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : 'Não foi possível abrir este PDF.')
      } finally {
        if (!disposed) setLoading(false)
      }
    }

    void openPdf()
    return () => {
      disposed = true
      void loadingTask?.destroy()
      viewerState.current = null
    }
  }, [url])

  useEffect(() => {
    containerRef.current?.classList.toggle('pdf-fields-highlighted', highlightFields)
  }, [highlightFields])

  function previousPage() {
    const viewer = viewerState.current?.pdfViewer
    if (viewer) viewer.currentPageNumber = Math.max(1, viewer.currentPageNumber - 1)
  }

  function nextPage() {
    const viewer = viewerState.current?.pdfViewer
    if (!viewer) return
    viewer.currentPageNumber = Math.min(viewer.pagesCount, viewer.currentPageNumber + 1)
  }

  function zoom(delta: number) {
    const viewer = viewerState.current?.pdfViewer
    if (!viewer) return
    viewer.currentScale = Math.min(5, Math.max(.25, viewer.currentScale * delta))
  }

  function toggleFit() {
    const viewer = viewerState.current?.pdfViewer
    if (!viewer) return
    viewer.currentScaleValue = viewer.currentScaleValue === 'page-width' ? 'page-fit' : 'page-width'
  }

  function runSearch(next = false) {
    const state = viewerState.current
    if (!state) return
    state.eventBus.dispatch('find', {
      source: window,
      type: next ? 'again' : '',
      query: search,
      phraseSearch: true,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: false,
    })
  }

  async function exportPdfFallback(pdfDocument: pdfjsLib.PDFDocumentProxy): Promise<Uint8Array> {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Não foi possível reler o PDF original para a cópia local.')
    const source = await response.arrayBuffer()
    const pdf = await PDFDocument.load(source, { updateMetadata: false })
    const form = pdf.getForm()
    const objects = await pdfDocument.getFieldObjects() ?? {}
    const byId = new Map<string, { name: string; obj: Record<string, unknown> }>()
    for (const [fieldName, list] of Object.entries(objects)) {
      for (const obj of list as Record<string, unknown>[]) byId.set(String(obj.id), { name: fieldName, obj })
    }

    const storage = pdfDocument.annotationStorage
    const allValues = typeof storage.getAll === 'function' ? storage.getAll() : null
    const map = new Map(Object.entries(allValues ?? {}))
    for (const [id, rawValue] of map) {
      const ref = byId.get(id)
      if (!ref || !rawValue || typeof rawValue !== 'object') continue
      const value = (rawValue as { value?: unknown }).value
      try {
        const field = form.getField(ref.name)
        if (field instanceof PDFTextField) {
          field.setText(value == null ? undefined : String(value))
        } else if (field instanceof PDFCheckBox) {
          if (value) field.check()
          else field.uncheck()
        }
        else if (field instanceof PDFRadioGroup) {
          const radioValue = String(ref.obj.exportValue ?? ref.obj.buttonValue ?? '')
          if (value && radioValue) field.select(radioValue)
        } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
          const selections = Array.isArray(value) ? value : [value]
          field.select(selections.filter((item) => item != null).map(String))
        }
      } catch {
        // Campo incompatível é preservado sem transformar o restante do PDF.
      }
    }
    return pdf.save()
  }

  async function exportPdf(): Promise<Uint8Array> {
    const state = viewerState.current
    if (!state) throw new Error('O PDF ainda não terminou de carregar.')
    try {
      return new Uint8Array(await state.pdfDocument.saveDocument())
    } catch {
      return exportPdfFallback(state.pdfDocument)
    }
  }

  async function saveCopy() {
    if (!viewerState.current) return
    setSaving(true)
    setSaveStatus('SALVANDO…')
    try {
      const bytes = await exportPdf()
      const suggestedName = name.toLowerCase().endsWith('.pdf') ? name.replace(/\.pdf$/i, ' — cópia.pdf') : `${name} — cópia.pdf`
      const pickerWindow = window as unknown as {
        showSaveFilePicker?: (options: {
          suggestedName: string
          types: { description: string; accept: Record<string, string[]> }[]
        }) => Promise<{
          createWritable: () => Promise<{ write: (data: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }>
        }>
      }
      if (typeof pickerWindow.showSaveFilePicker === 'function') {
        const handle = await pickerWindow.showSaveFilePicker({
          suggestedName,
          types: [{ description: 'Documento PDF', accept: { 'application/pdf': ['.pdf'] } }],
        })
        const writable = await handle.createWritable()
        await writable.write(bytes)
        await writable.close()
        setSaveStatus('CÓPIA SALVA')
        setDirty(false)
      } else {
        const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })
        const downloadUrl = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = downloadUrl
        link.download = suggestedName
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 15000)
        setSaveStatus('DOWNLOAD INICIADO')
        setDirty(true)
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setSaveStatus('ERRO AO SALVAR')
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar a cópia.')
    } finally {
      setSaving(false)
    }
  }

  function requestClose() {
    if (dirty) setClosePrompt(true)
    else onClose()
  }

  return <section className="muthr-pdf-reader" role="region" aria-label={`Leitor PDF: ${name}`}>
    <header className="muthr-pdf-toolbar">
      <div className="muthr-pdf-title"><p className="eyebrow">PDF.SYS // LEITOR LOCAL</p><strong title={name}>{name}</strong></div>
      <div className="muthr-pdf-actions">
        <button className="secondary-button" type="button" onClick={() => setSearchOpen((value) => !value)}>BUSCAR</button>
        <button className="primary-button" type="button" disabled={saving || loading} onClick={() => void saveCopy()}>{saving ? 'SALVANDO…' : 'SALVAR CÓPIA'}</button>
        <button className="secondary-button" type="button" onClick={() => setSettingsOpen((value) => !value)}>CONFIGURAÇÕES</button>
        <button className="text-button" type="button" onClick={requestClose}>FECHAR</button>
      </div>
      <span className={`muthr-pdf-status ${dirty ? 'dirty' : ''}`} aria-live="polite">{saveStatus}</span>
    </header>

    {searchOpen && <div className="muthr-pdf-search">
      <input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') runSearch(false) }} placeholder="Pesquisar no documento…" />
      <span>{searchCount}</span>
      <button className="secondary-button" type="button" onClick={() => runSearch(true)}>PRÓXIMO</button>
      <button className="text-button" type="button" onClick={() => setSearchOpen(false)}>FECHAR BUSCA</button>
    </div>}

    {settingsOpen && <div className="muthr-pdf-settings">
      <label><input type="checkbox" checked={highlightFields} onChange={(event) => setHighlightFields(event.target.checked)} />Destacar campos editáveis</label>
      <button className="text-button" type="button" onClick={() => setSettingsOpen(false)}>FECHAR</button>
    </div>}

    {error && <div className="muthr-pdf-error" role="alert">{error}</div>}
    <div className="muthr-pdf-workspace">
      <PdfDiceSidebar identityKey={identityKey} />
      <div className="muthr-pdf-stage">
        {loading && <div className="muthr-pdf-loading">ABRINDO DOCUMENTO LOCALMENTE…</div>}
        <div ref={containerRef} className={`muthr-pdf-container ${highlightFields ? 'pdf-fields-highlighted' : ''}`}>
          <div ref={viewerRef} className="pdfViewer" />
        </div>
      </div>
    </div>
    <div className="muthr-pdf-controls" aria-label="Controles da página">
      <button type="button" onClick={previousPage} aria-label="Página anterior">‹</button>
      <span>{page} / {pages}</span>
      <button type="button" onClick={nextPage} aria-label="Próxima página">›</button>
      <button type="button" onClick={() => zoom(.8)} aria-label="Diminuir zoom">−</button>
      <span>{Math.round(scale * 100)}%</span>
      <button type="button" onClick={() => zoom(1.25)} aria-label="Aumentar zoom">+</button>
      <button type="button" onClick={toggleFit}>AJUSTAR</button>
    </div>

    {closePrompt && <div className="muthr-pdf-modal-backdrop" role="presentation">
      <div className="muthr-pdf-modal" role="dialog" aria-modal="true" aria-label="Alterações não salvas">
        <p className="eyebrow">ALTERAÇÕES NÃO SALVAS</p>
        <h2>{name}</h2>
        <p>Deseja salvar uma cópia antes de fechar o documento?</p>
        <div>
          <button className="secondary-button" type="button" onClick={() => setClosePrompt(false)}>CANCELAR</button>
          <button className="danger-button" type="button" onClick={() => { setClosePrompt(false); onClose() }}>DESCARTAR</button>
          <button className="primary-button" type="button" disabled={saving} onClick={async () => { await saveCopy(); }}>SALVAR CÓPIA</button>
        </div>
      </div>
    </div>}
  </section>
}
