import { COLUMNS, type Row } from '../src/data/schema.ts'

/**
 * Small, fast, seedable PRNG (mulberry32). Same seed, same fixture, so
 * benchmark numbers are comparable across machines and runs.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FIRST = ['Ava', 'Liam', 'Maya', 'Noah', 'Zara', 'Ethan', 'Isha', 'Lucas', 'Mia', 'Omar', 'Priya', 'Sven', 'Yuki', 'Leo', 'Nina', 'Arjun']
const LAST = ['Patel', 'Smith', 'Müller', 'García', 'Kim', "O'Brien", 'Rossi', 'Nguyen', 'Silva', 'Kowalski', 'Haddad', 'Tanaka', 'Sharma', 'Dubois']
const PLACES: ReadonlyArray<readonly [city: string, country: string]> = [
  ['Berlin', 'DE'], ['Munich', 'DE'], ['London', 'GB'], ['Manchester', 'GB'], ['Paris', 'FR'],
  ['Lyon', 'FR'], ['Madrid', 'ES'], ['Bengaluru', 'IN'], ['Pune', 'IN'], ['New York', 'US'],
  ['Austin', 'US'], ['Toronto', 'CA'], ['São Paulo', 'BR'], ['Tokyo', 'JP'], ['Sydney', 'AU'],
]
const DEPARTMENTS = ['Engineering', 'Sales', 'Support', 'Finance', 'Marketing', 'Operations', 'Legal', 'Design']
// Deliberately awkward values so the CSV parser has to handle RFC 4180 quoting.
const NOTES = ['', '', '', 'Prefers email', 'Remote, part-time', 'Said "call after 5pm"', 'Moved teams\nin Q2', 'VIP', 'On leave', 'Needs laptop, monitor']

const DAY_MS = 86_400_000
const JOINED_FROM = Date.UTC(2015, 0, 1)
const JOINED_SPAN_DAYS = 365 * 10

const pick = <T>(rand: () => number, list: ReadonlyArray<T>): T => list[Math.floor(rand() * list.length)]

export function makeRow(id: number, rand: () => number): Row {
  const first = pick(rand, FIRST)
  const last = pick(rand, LAST)
  const [city, country] = pick(rand, PLACES)
  return {
    id,
    name: `${first} ${last}`,
    email: `${first}.${last}.${id}@example.com`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9.@]/g, ''),
    city,
    country,
    department: pick(rand, DEPARTMENTS),
    salary: 30_000 + Math.floor(rand() * 170_000),
    joined: new Date(JOINED_FROM + Math.floor(rand() * JOINED_SPAN_DAYS) * DAY_MS).toISOString().slice(0, 10),
    active: rand() < 0.85,
    score: Math.round(rand() * 1000) / 10,
    notes: pick(rand, NOTES),
  }
}

/** RFC 4180: quote a field only if it contains a comma, quote, CR or LF; double inner quotes. */
export function csvField(value: string | number | boolean): string {
  const s = String(value)
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function rowToCsv(row: Row): string {
  return COLUMNS.map((c) => csvField(row[c])).join(',')
}

export const csvHeader = (): string => COLUMNS.join(',')

/**
 * Yields the CSV in chunks of `batch` lines (each chunk ends with "\n"),
 * so the writer never holds the whole file in memory.
 */
export function* generateCsv(rows: number, seed: number, batch = 1000): Generator<string> {
  const rand = mulberry32(seed)
  let buf: string[] = [csvHeader()]
  for (let id = 1; id <= rows; id++) {
    buf.push(rowToCsv(makeRow(id, rand)))
    if (buf.length >= batch) {
      yield buf.join('\n') + '\n'
      buf = []
    }
  }
  if (buf.length) yield buf.join('\n') + '\n'
}
