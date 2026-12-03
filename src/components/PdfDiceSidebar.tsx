import { useCallback, useEffect, useRef, useState, type FormEvent, type FocusEvent } from 'react'
import {
  addPdfDie,
  createDefaultPdfDiceSettings,
  createPdfDiceTable,
  formatPdfDiceResult,
  getPdfDiceSettings,
  parsePdfDiceModifier,
  pdfDiceDisplayModes,
  pdfDiceTypes,
  removePdfDie,
  rollPdfDiceTable,
  savePdfDiceSettings,
  selectPdfDiceTable,
  setPdfDiceDisplayMode,
  updatePdfDieQuantity,
  updatePdfDiceModifier,
  type PdfDiceDisplayMode,
  type PdfDiceEntry,
  type PdfDiceRoll,
  type PdfDiceSettings,
  type PdfDiceTable,
  type PdfDiceType,
} from '../lib/pdf-dice'

type PdfDiceSidebarProps = {
  identityKey: string
}

const displayModeLabels: Record<PdfDiceDisplayMode, string> = {
  list: 'LISTA',
  sum: 'SOMA',
  hybrid: 'HÍBRIDO',
}

export function PdfDiceSidebar({ identityKey }: PdfDiceSidebarProps) {
  const [settings, setSettings] = useState(createDefaultPdfDiceSettings)
  const settingsRef = useRef(settings)
  const loadGeneration = useRef(0)
  const [loaded, setLoaded] = useState<{ identityKey: string; error: string | null }>({ identityKey: '', error: null })
  const [saveError, setSaveError] = useState('')
  const [collapsed, setCollapsed] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [tableName, setTableName] = useState('')
  const [createError, setCreateError] = useState('')
  const [selectedDieType, setSelectedDieType] = useState<PdfDiceType | null>(null)
  const [rollResult, setRollResult] = useState<PdfDiceRoll | null>(null)

  const ready = loaded.identityKey === identityKey && loaded.error === null
  const loadError = loaded.identityKey === identityKey ? loaded.error : null
  const table = settings.tables.find((candidate) => candidate.id === settings.selectedTableId) ?? null

  useEffect(() => {
    const generation = ++loadGeneration.current
    void getPdfDiceSettings(identityKey)
      .then((result) => {
        if (generation !== loadGeneration.current) return
        settingsRef.current = result
        setSettings(result)
        setLoaded({ identityKey, error: null })
      })
      .catch((cause: unknown) => {
        if (generation !== loadGeneration.current) return
        const message = errorMessage(cause)
        console.error('[PDF.SYS dados] Falha ao carregar as mesas locais', cause)
        setLoaded({ identityKey, error: message })
      })
    return () => { loadGeneration.current += 1 }
  }, [identityKey])

  const updateSettings = useCallback((update: (current: PdfDiceSettings) => PdfDiceSettings) => {
    const next = update(settingsRef.current)
    if (next === settingsRef.current) return
    settingsRef.current = next
    setSettings(next)
    setSaveError('')
    void savePdfDiceSettings(identityKey, next).catch((cause: unknown) => {
      const message = errorMessage(cause)
      console.error('[PDF.SYS dados] Falha ao salvar as mesas locais', cause)
      setSaveError(message)
    })
  }, [identityKey])

  function handleCreateTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      updateSettings((current) => createPdfDiceTable(current, tableName))
      setTableName('')
      setCreateError('')
      setCreateOpen(false)
      setSelectedDieType(null)
      setRollResult(null)
    } catch (cause) {
      setCreateError(errorMessage(cause))
    }
  }

  function handleSelectTable(tableId: string) {
    if (!tableId) return
    updateSettings((current) => selectPdfDiceTable(current, tableId))
    setSelectedDieType(null)
    setRollResult(null)
  }

  function handleSelectDie(type: string, select: HTMLSelectElement) {
    select.value = ''
    if (!table || !pdfDiceTypes.includes(type as PdfDiceType)) return
    const diceType = type as PdfDiceType
    updateSettings((current) => addPdfDie(current, table.id, diceType))
    setSelectedDieType(diceType)
    setRollResult(null)
  }

  function handleRoll() {
    if (!table) return
    try {
      setRollResult(rollPdfDiceTable(table))
      setSaveError('')
    } catch (cause) {
      setSaveError(errorMessage(cause))
    }
  }

  function cycleDisplayMode() {
    const currentIndex = pdfDiceDisplayModes.indexOf(settings.displayMode)
    const nextMode = pdfDiceDisplayModes[(currentIndex + 1) % pdfDiceDisplayModes.length]
    updateSettings((current) => setPdfDiceDisplayMode(current, nextMode))
  }

  return <aside
    className={`muthr-pdf-dice-sidebar ${collapsed ? 'is-collapsed' : ''}`}
    aria-label="Painel de rolagem de dados"
  >
    <div className="muthr-pdf-dice-heading">
      {!collapsed && <span className="eyebrow">DADOS.SYS</span>}
      <button
        className="muthr-pdf-dice-collapse"
        type="button"
        aria-label={collapsed ? 'Expandir painel de dados' : 'Recolher painel de dados'}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
      >{collapsed ? '›' : '‹'}</button>
    </div>

    {!collapsed && <div className="muthr-pdf-dice-content">
      {!ready && !loadError && <p className="muthr-pdf-dice-message">CARREGANDO MESAS LOCAIS…</p>}
      {loadError && <p className="muthr-pdf-dice-error" role="alert">{loadError}</p>}
      {saveError && <p className="muthr-pdf-dice-error" role="alert">{saveError}</p>}

      <div className="muthr-pdf-dice-scroll">
        <div className="muthr-pdf-dice-table-select">
          <label htmlFor="muthr-pdf-dice-table">MESA</label>
          <div>
            <select
              id="muthr-pdf-dice-table"
              className="muthr-pdf-dice-native-select"
              value={table?.id ?? ''}
              disabled={!ready || settings.tables.length === 0}
              onChange={(event) => handleSelectTable(event.currentTarget.value)}
            >
              {!table && <option value="">Selecione uma mesa</option>}
              {settings.tables.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
            <button
              type="button"
              className="muthr-pdf-dice-add-table"
              aria-label="Criar mesa de dados"
              disabled={!ready}
              onClick={() => { setTableName(''); setCreateError(''); setCreateOpen(true) }}
            >+</button>
          </div>
        </div>

        <label className="muthr-pdf-dice-field-label" htmlFor="muthr-pdf-dice-type">ADICIONAR TIPO</label>
        <select
          id="muthr-pdf-dice-type"
          className="muthr-pdf-dice-native-select muthr-pdf-dice-type-select"
          defaultValue=""
          disabled={!ready || !table}
          onChange={(event) => handleSelectDie(event.currentTarget.value, event.currentTarget)}
        >
          <option value="">Escolher dado…</option>
          {pdfDiceTypes.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>

        <div className="muthr-pdf-dice-configured">
          {table?.dice.length
            ? table.dice.map((die) => <PdfDiceRow
              key={`${table.id}:${die.type}`}
              die={die}
              selected={selectedDieType === die.type}
              disabled={!ready}
              onQuantityChange={(quantity) => {
                setRollResult(null)
                updateSettings((current) => updatePdfDieQuantity(current, table.id, die.type, quantity))
              }}
              onRemove={() => {
                updateSettings((current) => removePdfDie(current, table.id, die.type))
                if (selectedDieType === die.type) setSelectedDieType(null)
                setRollResult(null)
              }}
            />)
            : <p className="muthr-pdf-dice-empty">{table ? 'Selecione um tipo de dado para começar.' : 'Crie ou selecione uma mesa.'}</p>}
        </div>

        {table && <>
          <label className="muthr-pdf-dice-field-label" htmlFor="muthr-pdf-dice-modifier">MODIFICADOR</label>
          <PdfDiceModifierInput
            key={table.id}
            table={table}
            disabled={!ready}
            onChange={(modifier) => {
              setRollResult(null)
              updateSettings((current) => updatePdfDiceModifier(current, table.id, modifier))
            }}
          />
          <button
            className="primary-button muthr-pdf-dice-roll"
            type="button"
            disabled={!ready || table.dice.length === 0}
            onClick={handleRoll}
          >ROLAR DADOS</button>
        </>}

        {rollResult && table && <PdfDiceResult result={rollResult} mode={settings.displayMode} />}
      </div>

      <button
        className="muthr-pdf-dice-display-mode"
        type="button"
        disabled={!ready}
        onClick={cycleDisplayMode}
        aria-label={`Formato dos resultados: ${displayModeLabels[settings.displayMode]}. Alterar formato`}
      >FORMATO: {displayModeLabels[settings.displayMode]}</button>
    </div>}

    {createOpen && <div className="muthr-pdf-dice-dialog-backdrop">
      <section className="muthr-pdf-dice-dialog" role="dialog" aria-modal="true" aria-labelledby="muthr-pdf-dice-dialog-title">
        <p className="eyebrow">DADOS.SYS // NOVA MESA</p>
        <h2 id="muthr-pdf-dice-dialog-title">Criar mesa de dados</h2>
        <form onSubmit={handleCreateTable}>
          <label htmlFor="muthr-pdf-dice-table-name">Nome da mesa</label>
          <input
            id="muthr-pdf-dice-table-name"
            autoFocus
            maxLength={60}
            value={tableName}
            onChange={(event) => setTableName(event.currentTarget.value)}
            placeholder="Ex.: Perícia"
          />
          {createError && <p className="muthr-pdf-dice-error" role="alert">{createError}</p>}
          <div>
            <button className="secondary-button" type="button" onClick={() => setCreateOpen(false)}>CANCELAR</button>
            <button className="primary-button" type="submit">CRIAR MESA</button>
          </div>
        </form>
      </section>
    </div>}
  </aside>
}

function PdfDiceRow({ die, selected, disabled, onQuantityChange, onRemove }: {
  die: PdfDiceEntry
  selected: boolean
  disabled: boolean
  onQuantityChange: (quantity: number) => void
  onRemove: () => void
}) {
  function validateQuantity(event: FocusEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const parsed = Number(input.value)
    if (!input.value || !Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      input.setCustomValidity('Informe um inteiro entre 1 e 100.')
      input.reportValidity()
      input.value = String(die.quantity)
      input.setCustomValidity('')
      return
    }
    input.setCustomValidity('')
    onQuantityChange(parsed)
  }

  return <div className={`muthr-pdf-dice-row ${selected ? 'is-selected' : ''}`}>
    <strong>{die.type}</strong>
    <label>
      <span className="visually-hidden">Quantidade de {die.type}</span>
      <input
        type="number"
        min={1}
        max={100}
        step={1}
        inputMode="numeric"
        defaultValue={die.quantity}
        disabled={disabled}
        aria-label={`Quantidade de ${die.type}`}
        title="Informe um inteiro entre 1 e 100."
        onInput={(event) => event.currentTarget.setCustomValidity('')}
        onBlur={validateQuantity}
      />
    </label>
    <button
      type="button"
      className="muthr-pdf-dice-remove"
      aria-label={`Excluir ${die.type} da mesa`}
      disabled={disabled}
      onClick={onRemove}
    ><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 3h8l1 2h4v2H3V5h4l1-2Zm-3 6h14l-1 12H6L5 9Zm4 2v8h2v-8H9Zm4 0v8h2v-8h-2Z" /></svg></button>
  </div>
}

function PdfDiceModifierInput({ table, disabled, onChange }: {
  table: PdfDiceTable
  disabled: boolean
  onChange: (modifier: number) => void
}) {
  function commitModifier(event: FocusEvent<HTMLInputElement>) {
    const input = event.currentTarget
    try {
      const parsed = parsePdfDiceModifier(input.value)
      input.value = String(parsed)
      input.setCustomValidity('')
      onChange(parsed)
    } catch (cause) {
      input.setCustomValidity(errorMessage(cause))
      input.reportValidity()
      input.value = String(table.modifier)
      input.setCustomValidity('')
    }
  }

  return <input
    className="muthr-pdf-dice-modifier"
    id="muthr-pdf-dice-modifier"
    type="text"
    inputMode="text"
    defaultValue={table.modifier}
    disabled={disabled}
    aria-label="Modificador da mesa"
    onInput={(event) => event.currentTarget.setCustomValidity('')}
    onBlur={commitModifier}
  />
}

function PdfDiceResult({ result, mode }: { result: PdfDiceRoll; mode: PdfDiceDisplayMode }) {
  if (mode === 'sum') {
    return <section className="muthr-pdf-dice-result" aria-live="polite">
      <p className="eyebrow">RESULTADO // TOTAL FINAL</p>
      <strong className="muthr-pdf-dice-total">{result.total}</strong>
    </section>
  }

  return <section className="muthr-pdf-dice-result" aria-live="polite">
    <p className="eyebrow">RESULTADO // ROLAGEM ATUAL</p>
    <ul>
      {result.entries.map((entry) => <li key={entry.type}>
        <strong>{entry.type}</strong>
        <span>{entry.rolls.map((value) => formatPdfDiceResult(entry.type, value)).join(' · ')}</span>
      </li>)}
    </ul>
    {mode === 'hybrid' && <div className="muthr-pdf-dice-total-breakdown">
      <span>SOMA DOS DADOS <strong>{result.subtotal}</strong></span>
      <span>MODIFICADOR <strong>{result.modifier > 0 ? `+${result.modifier}` : result.modifier}</strong></span>
      <span>TOTAL FINAL <strong>{result.total}</strong></span>
    </div>}
  </section>
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Não foi possível concluir a operação com os dados.'
}
