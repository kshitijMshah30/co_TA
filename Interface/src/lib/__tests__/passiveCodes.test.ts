import { describe, expect, it } from 'vitest'
import { capCodeFor, capInAllUnits, formatCap, parseCapCode } from '../capacitor'
import { bandsFor, formatInd, indCodeFor, parseIndCode, readBands } from '../inductor'
import { isStandard, nearestStandard, parseValue } from '../passiveCodes'

const cap = (code: string) => {
  const r = parseCapCode(code)
  if (!r.ok) throw new Error(r.error)
  return r.reading
}
const ind = (code: string) => {
  const r = parseIndCode(code)
  if (!r.ok) throw new Error(r.error)
  return r.reading
}

describe('capacitor code -> value', () => {
  it.each([
    ['104', 100_000], ['103', 10_000], ['222', 2_200], ['105', 1_000_000],
    ['471', 470], ['100', 10], ['101', 100], ['220', 22], ['47', 47],
    ['4R7', 4.7], ['1R0', 1], ['R50', 0.5], ['109', 1], ['228', 0.22],
  ])('%s = %s pF', (code, pF) => {
    expect(cap(code as string).pF).toBeCloseTo(pF as number, 9)
  })

  it('reads tolerance letters', () => {
    expect(cap('104K').tolerance).toEqual({ kind: 'percent', plus: 10, minus: 10 })
    expect(cap('104K').range).toEqual([90_000, 110_000])
    expect(cap('103J').range).toEqual([9_500, 10_500])
    expect(cap('104Z').range).toEqual([80_000, 180_000])
    expect(cap('4R7C').range).toEqual([4.45, 4.95])
  })

  it('reads voltage codes in front (film caps)', () => {
    const r = cap('2A104J')
    expect(r.pF).toBe(100_000)
    expect(r.volts).toBe(100)
    expect(r.toleranceLetter).toBe('J')
    expect(cap('1H473K').volts).toBe(50)
  })

  it('is case and space insensitive', () => {
    expect(cap(' 104 k ').pF).toBe(100_000)
  })

  it.each(['', 'abc', '107', '1047', '0', '10x'])('rejects %j', (code) => {
    expect(parseCapCode(code).ok).toBe(false)
  })
})

describe('capacitor value -> code', () => {
  it.each([
    [100_000, '104'], [10_000, '103'], [2_200, '222'], [1_000_000, '105'],
    [470, '471'], [10, '100'], [4.7, '4R7'], [1, '1R0'], [0.5, '0R5'],
  ])('%s pF -> %s', (pF, code) => {
    expect(capCodeFor(pF as number)).toEqual({ code, exact: true })
  })

  it('flags values that need rounding', () => {
    expect(capCodeFor(123_000)).toEqual({ code: '124', exact: false })
  })

  it('has no code above 99 µF', () => {
    expect(capCodeFor(100e6)).toBeNull()
  })

  it('round-trips', () => {
    for (const code of ['104', '222', '471', '4R7', '335']) {
      expect(capCodeFor(cap(code).pF)?.code).toBe(code)
    }
  })
})

describe('capacitor formatting', () => {
  it('picks the readable unit', () => {
    expect(formatCap(470)).toEqual({ value: '470', unit: 'pF' })
    expect(formatCap(100_000)).toEqual({ value: '100', unit: 'nF' })
    expect(formatCap(1_000_000)).toEqual({ value: '1', unit: 'µF' })
    expect(capInAllUnits(100_000)).toBe('100000 pF = 100 nF = 0.1 µF')
  })
})

describe('inductor codes', () => {
  it.each([
    ['101', 100], ['470', 47], ['102', 1000], ['4R7', 4.7], ['R47', 0.47], ['1R0', 1], ['221', 220],
  ])('%s = %s µH', (code, uH) => {
    expect(ind(code as string).uH).toBeCloseTo(uH as number, 9)
  })

  it('reads tolerance letters', () => {
    expect(ind('101K').range).toEqual([90, 110])
  })

  it.each(['', 'abc', '109', '1010'])('rejects %j', (code) => {
    expect(parseIndCode(code).ok).toBe(false)
  })

  it.each([[100, '101'], [47, '470'], [4.7, '4R7'], [0.47, 'R47'], [1, '1R0']])('%s µH -> %s', (uH, code) => {
    expect(indCodeFor(uH as number)?.code).toBe(code)
  })
})

describe('inductor color bands', () => {
  it('reads Yellow-Violet-Black-Gold as 47 µH ±5%', () => {
    const r = readBands('yellow', 'violet', 'black', 'gold')!
    expect(r.uH).toBe(47)
    expect(r.tolerancePct).toBe(5)
    expect(r.range).toEqual([44.65, 49.35])
  })

  it('reads Brown-Black-Red-Silver as 1000 µH ±10%', () => {
    expect(readBands('brown', 'black', 'red', 'silver')!.uH).toBe(1000)
  })

  it('reads gold multiplier as x0.1', () => {
    expect(readBands('yellow', 'violet', 'gold', 'gold')!.uH).toBeCloseTo(4.7, 9)
  })

  it('gives bands for a value', () => {
    expect(bandsFor(47)?.bands).toEqual(['yellow', 'violet', 'black'])
    expect(bandsFor(1000)?.bands).toEqual(['brown', 'black', 'red'])
    expect(bandsFor(4.7)?.bands).toEqual(['yellow', 'violet', 'gold'])
    expect(bandsFor(0.47)?.bands).toEqual(['yellow', 'violet', 'silver'])
  })

  it('formats', () => {
    expect(formatInd(0.47)).toEqual({ value: '470', unit: 'nH' })
    expect(formatInd(47)).toEqual({ value: '47', unit: 'µH' })
    expect(formatInd(1000)).toEqual({ value: '1', unit: 'mH' })
  })
})

describe('shared helpers', () => {
  it('parses typed values', () => {
    expect(parseValue('100n', 'F', 1e-12)).toBeCloseTo(100e-9, 15)
    expect(parseValue('0.1uF', 'F', 1e-12)).toBeCloseTo(0.1e-6, 15)
    expect(parseValue('4n7', 'F', 1e-12)).toBeCloseTo(4.7e-9, 15)
    expect(parseValue('47', 'F', 1e-12)).toBeCloseTo(47e-12, 18)
    expect(parseValue('10 µF', 'F', 1e-12)).toBeCloseTo(10e-6, 12)
    expect(parseValue('1.5mH', 'H', 1e-6)).toBeCloseTo(1.5e-3, 12)
    expect(parseValue('4u7', 'H', 1e-6)).toBeCloseTo(4.7e-6, 12)
    expect(parseValue('abc', 'F', 1e-12)).toBeNull()
    // a unit with no prefix is the base unit, not bareScale
    expect(parseValue('1H', 'H', 1e-6)).toBe(1)
    expect(parseValue('2F', 'F', 1e-12)).toBe(2)
    expect(parseValue('100', 'H', 1e-6)).toBeCloseTo(100e-6, 12)
  })

  it('finds the nearest E12 value', () => {
    expect(nearestStandard(4500)).toBe(4700)
    expect(nearestStandard(95)).toBe(100)
    expect(isStandard(47_000)).toBe(true)
    expect(isStandard(50_000)).toBe(false)
  })
})
