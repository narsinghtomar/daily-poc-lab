import { describe, expect, it } from 'vitest'
import { EMPTY_SUMMARY, formatSummary, summarize, within } from './blocking.ts'

describe('summarize', () => {
  it('is empty for no tasks', () => {
    expect(summarize([])).toEqual(EMPTY_SUMMARY)
  })

  it('ignores tasks at or under 50 ms', () => {
    expect(summarize([{ startTime: 0, duration: 50 }, { startTime: 100, duration: 12 }])).toEqual(EMPTY_SUMMARY)
  })

  it('counts only the part over 50 ms as blocking', () => {
    const s = summarize([
      { startTime: 0, duration: 70 },
      { startTime: 200, duration: 450 },
      { startTime: 900, duration: 30 },
    ])
    expect(s).toEqual({ count: 2, blockingMs: 20 + 400, longestMs: 450, totalMs: 520 })
  })

  it('accepts a custom threshold', () => {
    expect(summarize([{ startTime: 0, duration: 70 }], 100).count).toBe(0)
  })
})

describe('within', () => {
  const tasks = [
    { startTime: 0, duration: 60 },
    { startTime: 100, duration: 80 },
    { startTime: 300, duration: 200 },
  ]

  it('keeps tasks that overlap the window', () => {
    expect(within(tasks, 50, 150)).toEqual([tasks[0], tasks[1]])
  })

  it('is open-ended by default', () => {
    expect(within(tasks, 400)).toEqual([tasks[2]])
  })

  it('drops tasks that ended before the window', () => {
    expect(within(tasks, 60)).toEqual([tasks[1], tasks[2]])
  })
})

describe('formatSummary', () => {
  it('reads naturally for zero, one and many', () => {
    expect(formatSummary(EMPTY_SUMMARY)).toBe('no long tasks')
    expect(formatSummary({ count: 1, blockingMs: 20.4, longestMs: 70.4, totalMs: 70.4 })).toBe(
      '1 long task, longest 70 ms, 20 ms blocking',
    )
    expect(formatSummary({ count: 3, blockingMs: 900, longestMs: 600, totalMs: 1050 })).toBe(
      '3 long tasks, longest 600 ms, 900 ms blocking',
    )
  })
})
