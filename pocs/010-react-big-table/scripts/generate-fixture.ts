/**
 * Writes public/data/rows-100k.csv.
 *
 *   node scripts/generate-fixture.ts [--rows N] [--seed N] [--out path] [--if-missing]
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { once } from 'node:events'
import { parseArgs } from 'node:util'
import { FIXTURE_FILE, FIXTURE_ROWS } from '../src/data/schema.ts'
import { generateCsv } from './fixture.ts'

const root = join(import.meta.dirname, '..')
const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: String(FIXTURE_ROWS) },
    seed: { type: 'string', default: '42' },
    out: { type: 'string', default: join(root, 'public', 'data', FIXTURE_FILE) },
    'if-missing': { type: 'boolean', default: false },
  },
})

const rows = Number(values.rows)
const seed = Number(values.seed)
if (!Number.isInteger(rows) || rows < 0) throw new Error(`--rows must be a non-negative integer, got ${values.rows}`)
if (!Number.isInteger(seed)) throw new Error(`--seed must be an integer, got ${values.seed}`)

const out = values.out
if (values['if-missing'] && existsSync(out)) process.exit(0)

mkdirSync(dirname(out), { recursive: true })
// Write to a temp file and rename, so an interrupted run never leaves a truncated fixture behind.
const tmp = `${out}.tmp`
const started = performance.now()
const stream = createWriteStream(tmp)
for (const chunk of generateCsv(rows, seed)) {
  if (!stream.write(chunk)) await once(stream, 'drain')
}
stream.end()
await once(stream, 'finish')
renameSync(tmp, out)

const mb = (statSync(out).size / 1024 / 1024).toFixed(1)
const ms = Math.round(performance.now() - started)
console.log(`Wrote ${rows.toLocaleString('en-US')} rows (${mb} MB) to ${relative(root, out)} in ${ms} ms`)
