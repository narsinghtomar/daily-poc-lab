import { describe, expect, it } from 'vitest'
import { isBaseline, readMode } from './mode.ts'

describe('readMode', () => {
  it('defaults to the optimized app', () => {
    expect(readMode('')).toEqual({ thread: 'worker', render: 'virtual' })
    expect(isBaseline(readMode(''))).toBe(false)
  })

  it('reads the baseline flag with or without a value', () => {
    expect(readMode('?baseline').thread).toBe('main')
    expect(readMode('?baseline=1').thread).toBe('main')
    expect(readMode('?baseline=0').thread).toBe('worker')
    expect(readMode('?baseline=false').thread).toBe('worker')
  })

  it('reads the render mode and ignores unknown values', () => {
    expect(readMode('?render=plain').render).toBe('plain')
    expect(readMode('?render=canvas').render).toBe('virtual')
    expect(readMode('?baseline&render=plain')).toEqual({ thread: 'main', render: 'plain' })
    expect(isBaseline(readMode('?render=plain'))).toBe(true)
  })
})
