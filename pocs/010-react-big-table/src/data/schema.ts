/**
 * Shape of the fixture CSV. Shared by the generator (Node) and the app
 * (browser), so it must stay free of DOM and Node APIs.
 */

export const FIXTURE_ROWS = 100_000
export const FIXTURE_FILE = 'rows-100k.csv'
/** Served by Vite from public/data/. */
export const FIXTURE_URL = `/data/${FIXTURE_FILE}`

export const COLUMNS = [
  'id',
  'name',
  'email',
  'city',
  'country',
  'department',
  'salary',
  'joined',
  'active',
  'score',
  'notes',
] as const

export type Column = (typeof COLUMNS)[number]

export interface Row {
  id: number
  name: string
  email: string
  city: string
  country: string
  department: string
  /** Whole currency units. */
  salary: number
  /** ISO date, YYYY-MM-DD. */
  joined: string
  active: boolean
  /** 0-100 with one decimal. */
  score: number
  /** Free text; sometimes contains commas, quotes or a newline. */
  notes: string
}
