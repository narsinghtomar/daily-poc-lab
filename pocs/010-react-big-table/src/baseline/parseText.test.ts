import { describe, expect, it } from 'vitest'
import { generateCsv } from '../../scripts/fixture.ts'
import { loadRows } from '../csv/load.ts'
import { parseRowsSync } from './parseText.ts'

describe('parseRowsSync', () => {
  it('gives exactly the rows the streaming worker path gives', async () => {
    const text = [...generateCsv(2_000, 3)].join('')
    const bytes = new TextEncoder().encode(text)
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        for (let i = 0; i < bytes.length; i += 4096) ctrl.enqueue(bytes.subarray(i, i + 4096))
        ctrl.close()
      },
    })
    const streamed = await loadRows(body)
    expect(parseRowsSync(text)).toEqual(streamed.rows)
  })

  it('rejects an empty file and a wrong header', () => {
    expect(() => parseRowsSync('')).toThrow('CSV is empty')
    expect(() => parseRowsSync('a,b\n1,2\n')).toThrow(/unexpected header/)
  })
})
