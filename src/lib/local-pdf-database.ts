const databaseName = 'muthr-local-pdf-library'
const databaseVersion = 2

export const personalPdfsStoreName = 'pdfs'
export const pdfDiceSettingsStoreName = 'dice-settings'

export type LocalPdfStoreName =
  | typeof personalPdfsStoreName
  | typeof pdfDiceSettingsStoreName

let databasePromise: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Este navegador não oferece armazenamento local para PDF.SYS.'))
  }

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(personalPdfsStoreName)) {
        const store = database.createObjectStore(personalPdfsStoreName, { keyPath: 'id' })
        store.createIndex('by_identity', 'identity_key', { unique: false })
      }
      if (!database.objectStoreNames.contains(pdfDiceSettingsStoreName)) {
        database.createObjectStore(pdfDiceSettingsStoreName, { keyPath: 'identity_key' })
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        databasePromise = null
      }
      resolve(database)
    }
    request.onerror = () => {
      databasePromise = null
      reject(request.error ?? new Error('Não foi possível abrir o armazenamento local do PDF.SYS.'))
    }
    request.onblocked = () => {
      databasePromise = null
      reject(new Error('O armazenamento local está ocupado em outra aba. Feche outras abas do MU/TH/R e tente novamente.'))
    }
  })

  return databasePromise
}

export function runLocalPdfTransaction<T>(
  storeName: LocalPdfStoreName,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, setResult: (value: T) => void) => void,
): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    let result: T
    let settled = false
    let activeTransaction: IDBTransaction | null = null
    try {
      const transaction = database.transaction(storeName, mode)
      activeTransaction = transaction
      transaction.oncomplete = () => {
        settled = true
        resolve(result)
      }
      transaction.onerror = () => {
        if (settled) return
        settled = true
        reject(transaction.error ?? new Error('Falha ao salvar dados locais do PDF.SYS.'))
      }
      transaction.onabort = () => {
        if (settled) return
        settled = true
        reject(transaction.error ?? new Error('A operação local do PDF.SYS foi cancelada.'))
      }
      operation(transaction.objectStore(storeName), (value) => { result = value })
    } catch (error) {
      activeTransaction?.abort()
      settled = true
      reject(error)
    }
  }))
}
