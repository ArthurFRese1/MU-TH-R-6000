import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, 'node_modules', 'pdfjs-dist')
const destination = resolve(root, 'public', 'pdfjs')

for (const [sourceDirectory, destinationDirectory] of [
  ['cmaps', 'cmaps'],
  ['standard_fonts', 'standard_fonts'],
  ['web/images', 'images'],
]) {
  const from = resolve(source, sourceDirectory)
  if (!existsSync(from)) continue
  mkdirSync(destination, { recursive: true })
  const to = resolve(destination, destinationDirectory)
  if (!existsSync(to)) cpSync(from, to, { recursive: true })
}
