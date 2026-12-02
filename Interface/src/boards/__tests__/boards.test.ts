/**
 * Boards: checking stored/imported/AI boards, the built-in boards, the student tab's search and
 * filters, and boards travelling with a course (profile, course file, tool suggestion).
 */
import { describe, expect, it } from 'vitest'
import { boardError, emptyBoard, groupsOf, matchPins, pinCount, pinKey, safeUrl, splitFunctions, toBoard } from '../board'
import { ARDUINO_UNO, BUILT_IN_BOARDS, ESP32_C3_DEVKITM, ESP32_DEVKITC, ESP32_S3_DEVKITC, FEATHER_ESP32_V2, FEATHER_HUZZAH32, NODEMCU_ESP8266, NUCLEO_F401RE, RASPBERRY_PI_PICO } from '../builtIn'
import type { BoardProfile } from '../types'
import { ECE20007, fromCourseFile, newCourse, toCourseFile, toProfile } from '../../courses/profile'
import { NEW_COURSE_TOOLS, suggestTools } from '../../courses/tools'
import type { LabModule } from '../../data/labCatalog'

const labels = (b: BoardProfile, keys: Set<string> | null) =>
  [...(keys ?? [])].map((k) => {
    const [h, i] = k.split(':').map(Number)
    return b.headers[h].pins[i].label
  })

describe('toBoard', () => {
  it('keeps a good board as it is', () => {
    for (const b of BUILT_IN_BOARDS) expect(toBoard(JSON.parse(JSON.stringify(b)))).toEqual(b)
  })

  it('drops pins without a label and headers without pins, instead of failing the board', () => {
    const b = toBoard({
      name: '  My  Board ',
      headers: [
        { name: 'A', side: 'left', pins: [{ label: 'IO1', functions: ['GPIO1', 'GPIO1', ' '] }, { label: ' ' }, 'junk'] },
        { name: 'Empty', side: 'right', pins: [] },
        { pins: [{ label: 'IO2' }] },
      ],
    })
    expect(b?.name).toBe('My Board')
    expect(b?.id).toBe('my-board')
    expect(b?.headers.map((h) => h.pins.map((p) => p.label))).toEqual([['IO1'], ['IO2']])
    expect(b?.headers[0].pins[0]).toEqual({ label: 'IO1', functions: ['GPIO1'], note: '' })
    // No side given: the second header goes on the right, like most dev boards.
    expect(b?.headers[1]).toMatchObject({ name: 'Header 2', side: 'right' })
    expect(b?.source).toBe('typed')
  })

  it('needs a name and at least one pin', () => {
    expect(toBoard({ name: 'X', headers: [] })).toBeNull()
    expect(toBoard({ headers: [{ pins: [{ label: 'A' }] }] })).toBeNull()
    expect(toBoard('board')).toBeNull()
    expect(toBoard(null)).toBeNull()
  })

  it('never keeps a datasheet link that could run script', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('')
    expect(safeUrl('data:text/html,hi')).toBe('')
    expect(safeUrl('https://example.com/ds.pdf')).toBe('https://example.com/ds.pdf')
    expect(toBoard({ ...ESP32_DEVKITC, datasheetUrl: 'javascript:alert(1)' })?.datasheetUrl).toBe('')
  })

  it('caps sizes so a bad upload can’t bloat the course', () => {
    const pins = Array.from({ length: 200 }, (_, i) => ({ label: `P${i}`, functions: Array.from({ length: 40 }, (_, j) => `F${j}`) }))
    const b = toBoard({ name: 'Big', headers: Array.from({ length: 20 }, () => ({ side: 'left', pins })) })
    expect(b?.headers).toHaveLength(8)
    expect(b?.headers[0].pins).toHaveLength(60)
    expect(b?.headers[0].pins[0].functions).toHaveLength(12)
  })
})

describe('built-in boards', () => {
  it('ESP32-DevKitC: 19 pins per side, in Espressif’s order', () => {
    expect(ESP32_DEVKITC.headers.map((h) => [h.side, h.pins.length])).toEqual([
      ['left', 19],
      ['right', 19],
    ])
    expect(ESP32_DEVKITC.headers[0].pins.slice(0, 4).map((p) => p.label)).toEqual(['3V3', 'EN', 'VP', 'VN'])
    expect(ESP32_DEVKITC.headers[1].pins.at(-1)?.label).toBe('CLK')
    // Every input-only pin says so, and none of them claims PWM.
    for (const label of ['VP', 'VN', 'IO34', 'IO35']) {
      const p = ESP32_DEVKITC.headers[0].pins.find((x) => x.label === label)!
      expect(p.note).toMatch(/input only/i)
      expect(p.functions).not.toContain('PWM')
    }
  })

  it('Arduino Uno: digital header on top, power and analog on the bottom', () => {
    expect(ARDUINO_UNO.headers.map((h) => [h.side, h.pins.length])).toEqual([
      ['top', 18],
      ['bottom', 7],
      ['bottom', 6],
    ])
    expect(pinCount(ARDUINO_UNO)).toBe(31)
  })

  it('the other boards have every header pin, in the makers’ order', () => {
    const shape = (b: BoardProfile) => b.headers.map((h) => [h.side, h.pins.length])
    expect(shape(ESP32_S3_DEVKITC)).toEqual([['left', 22], ['right', 22]])
    expect(shape(ESP32_C3_DEVKITM)).toEqual([['left', 15], ['right', 15]])
    expect(shape(FEATHER_ESP32_V2)).toEqual([['left', 16], ['right', 12]])
    expect(shape(FEATHER_HUZZAH32)).toEqual([['left', 16], ['right', 12]])
    expect(shape(NODEMCU_ESP8266)).toEqual([['left', 15], ['right', 15]])
    expect(shape(RASPBERRY_PI_PICO)).toEqual([['left', 20], ['right', 20]])
    expect(shape(NUCLEO_F401RE)).toEqual([['left', 8], ['left', 6], ['right', 10], ['right', 8]])
    expect(RASPBERRY_PI_PICO.headers[0].pins[0].label).toBe('GP0')
    expect(RASPBERRY_PI_PICO.headers[1].pins[0].label).toBe('VBUS')
    expect(RASPBERRY_PI_PICO.headers[1].pins.at(-1)?.label).toBe('GP16')
    // The Feather V2 moved SPI, I2C and serial; students wiring from the V1 numbers get it wrong.
    const fn = (b: BoardProfile, label: string) => b.headers.flatMap((h) => h.pins).find((p) => p.label === label)?.functions[0]
    expect([fn(FEATHER_ESP32_V2, 'SDA'), fn(FEATHER_HUZZAH32, 'SDA')]).toEqual(['GPIO22', 'GPIO23'])
    expect([fn(FEATHER_ESP32_V2, 'MI'), fn(FEATHER_HUZZAH32, 'MI')]).toEqual(['GPIO21', 'GPIO19'])
    expect(fn(NODEMCU_ESP8266, 'D4')).toBe('GPIO2')
    expect(fn(NUCLEO_F401RE, 'D13')).toBe('PA5')
  })

  it('every built-in board has warnings, a source link and a unique id', () => {
    for (const b of BUILT_IN_BOARDS) {
      expect(b.warnings.length).toBeGreaterThan(0)
      expect(b.datasheetUrl).toMatch(/^https:\/\//)
      expect(boardError(b)).toBeNull()
    }
    expect(new Set(BUILT_IN_BOARDS.map((b) => b.id)).size).toBe(BUILT_IN_BOARDS.length)
  })
})

describe('search and filters (student tab)', () => {
  it('an exact pin name lights up only that pin', () => {
    expect(labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, 'GPIO2', null))).toEqual(['IO2'])
    expect(labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, 'io2', null))).toEqual(['IO2'])
    expect(labels(ARDUINO_UNO, matchPins(ARDUINO_UNO, 'd13', null))).toEqual(['D13'])
  })

  it('part of a name matches every pin that has it', () => {
    const adc1 = labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, 'adc1', null))
    expect(adc1.sort()).toEqual(['IO32', 'IO33', 'IO34', 'IO35', 'VN', 'VP'].sort())
    // Notes count for longer words: "flash" finds the six flash pins.
    expect(matchPins(ESP32_DEVKITC, 'flash', null)?.size).toBe(6)
  })

  it('filters by what pins can do, and combines with the search', () => {
    expect(labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, '', 'i2c')).sort()).toEqual(['IO21', 'IO22'])
    expect(labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, '', 'dac')).sort()).toEqual(['IO25', 'IO26'])
    expect(labels(ARDUINO_UNO, matchPins(ARDUINO_UNO, '', 'pwm')).sort()).toEqual(['D10', 'D11', 'D3', 'D5', 'D6', 'D9'])
    expect(labels(ESP32_DEVKITC, matchPins(ESP32_DEVKITC, 'touch0', 'adc'))).toEqual(['IO4'])
    expect(matchPins(ESP32_DEVKITC, '', 'gnd')?.size).toBe(3)
  })

  it('no search and no filter means nothing is dimmed', () => {
    expect(matchPins(ESP32_DEVKITC, '  ', null)).toBeNull()
  })

  it('only offers filters the board has', () => {
    expect(groupsOf(ESP32_DEVKITC).map((g) => g.id)).toEqual(['power', 'gnd', 'adc', 'dac', 'pwm', 'i2c', 'spi', 'uart', 'touch'])
    expect(groupsOf(ARDUINO_UNO).map((g) => g.id)).not.toContain('dac')
    expect(groupsOf(ARDUINO_UNO).map((g) => g.id)).toContain('interrupt')
  })

  it('keys pins by header and position', () => {
    expect(matchPins(ESP32_DEVKITC, 'EN', null)).toEqual(new Set([pinKey(0, 1)]))
  })
})

describe('board editor rules', () => {
  it('says what to fix before saving', () => {
    expect(boardError(emptyBoard())).toMatch(/name/)
    const named = { ...emptyBoard(), name: 'Pico' }
    expect(boardError(named)).toMatch(/needs a label/)
    expect(boardError({ ...named, headers: [] })).toMatch(/at least one header/)
    expect(boardError({ ...ESP32_DEVKITC, datasheetUrl: 'ftp://x' })).toMatch(/https/)
  })

  it('splits typed functions on commas', () => {
    expect(splitFunctions('GPIO2, ADC2_CH2,, PWM ')).toEqual(['GPIO2', 'ADC2_CH2', 'PWM'])
  })
})

describe('a board travels with its course', () => {
  it('is kept by toProfile, and a broken board becomes none', () => {
    expect(toProfile({ id: 'ece36200', code: 'ECE 36200', board: ESP32_DEVKITC })?.board).toEqual(ESP32_DEVKITC)
    expect(toProfile({ id: 'ece36200', code: 'ECE 36200', board: { name: 'x', headers: 'no' } })?.board).toBeNull()
    expect(toProfile({ id: 'ece36200', code: 'ECE 36200' })?.board).toBeNull()
  })

  it('new courses and ECE 20007 start without a board or the tab', () => {
    expect(newCourse('ECE 36200', '', []).board).toBeNull()
    expect(NEW_COURSE_TOOLS.board).toBe(false)
    expect(ECE20007.profile.board).toBeNull()
    expect(ECE20007.profile.tools.board).toBe(false)
  })

  it('goes into the course file and comes back', () => {
    const profile = { ...newCourse('ECE 36200', 'Microprocessor Systems', []), board: ARDUINO_UNO }
    const back = fromCourseFile(JSON.parse(toCourseFile({ profile, classPasswordSha256: null })))
    expect('profile' in back && back.profile.board).toEqual(ARDUINO_UNO)
  })

  it('a lab that uses an ESP32 suggests the Pinout tab', () => {
    const lab = { id: 'l', label: 'Lab 4 · Blink', summary: 'Program the ESP32 to blink an LED.', objectives: [], keyConcepts: [], steps: [], stations: [] } as unknown as LabModule
    const s = suggestTools([lab], NEW_COURSE_TOOLS)
    expect(s.find((x) => x.id === 'board')?.reason).toMatch(/ESP32/)
  })
})
