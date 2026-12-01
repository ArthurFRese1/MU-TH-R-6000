import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, 'node_modules', 'pdfjs-dist')
const destination = resolve(root, 'public', 'pdfjs')

for (const directory of ['cmaps', 'standard_fonts']) {
  const from = resolve(source, directory)
  if (!existsSync(from)) continue
  mkdirSync(destination, { recursive: true })
  const to = resolve(destination, directory)
  if (!existsSync(to)) cpSync(from, to, { recursive: true })
}
