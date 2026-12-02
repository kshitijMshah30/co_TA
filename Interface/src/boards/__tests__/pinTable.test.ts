/**
 * Pasting a pin table: the shapes TAs actually copy (web tables, spreadsheets, Markdown, CSV, PDFs).
 */
import { describe, expect, it } from 'vitest'
import { parsePinTable, type PinTableRead } from '../pinTable'

const ok = (text: string): PinTableRead => {
  const r = parsePinTable(text)
  if ('error' in r) throw new Error(r.error)
  return r
}
const labels = (r: PinTableRead, h = 0) => r.headers[h].pins.map((p) => p.label)

// Espressif's ESP32-DevKitC table, as copying it from the web page gives it (tabs, footnotes).
const ESPRESSIF = [
  'J2',
  'No.\tName\tType\tFunction',
  '1\t3V3\tP\t3.3 V power supply',
  '2\tEN\tI\tCHIP_PU, Reset',
  '3\tVP\tI\tGPIO36, ADC1_CH0, S_VP',
  '14\tGND\tG\tGround',
  '16\tD2\tI/O\tGPIO9, D2 [2]',
  'J3',
  'No.\tName\tType\tFunction',
  '1\tGND\tG\tGround',
  '2\tIO23\tI/O\tGPIO23',
  '4\tTX\tI/O\tGPIO1, U0TXD',
].join('\n')

describe('parsePinTable', () => {
  it('reads a web table with captions into one header per table', () => {
    const r = ok(ESPRESSIF)
    expect(r.headers.map((h) => h.name)).toEqual(['J2', 'J3'])
    expect(labels(r, 0)).toEqual(['3V3', 'EN', 'VP', 'GND', 'D2'])
    expect(labels(r, 1)).toEqual(['GND', 'IO23', 'TX'])
    expect(r.headers[0].pins[2]).toEqual({ label: 'VP', functions: ['GPIO36', 'ADC1_CH0', 'S_VP'], note: 'Input only.' })
    expect(r.headers[0].pins[1].note).toBe('')
    // Footnote marks are dropped.
    expect(r.headers[0].pins[4].functions).toEqual(['GPIO9', 'D2'])
    expect(r.columns).toContain('Name → label on board')
    expect(r.columns).toContain('No. → pin number (ignored)')
  })

  it('reads a Markdown table', () => {
    const r = ok(['| Pin | Name | Description | Notes |', '|---|---|---|---|', '| 1 | GP0 | GPIO0, UART0 TX, I2C0 SDA | |', '| 2 | GP1 | GPIO1, UART0 RX | Boot pin |'].join('\n'))
    expect(labels(r)).toEqual(['GP0', 'GP1'])
    expect(r.headers[0].pins[1]).toEqual({ label: 'GP1', functions: ['GPIO1', 'UART0 RX'], note: 'Boot pin' })
  })

  it('reads CSV with quoted function lists', () => {
    const r = ok(['Label,Functions,Note', 'D13,"Digital I/O, SPI SCK, LED",', 'A4,"Analog in, I2C SDA",Same as SDA'].join('\n'))
    expect(r.headers[0].pins).toEqual([
      { label: 'D13', functions: ['Digital I/O', 'SPI SCK', 'LED'], note: '' },
      { label: 'A4', functions: ['Analog in', 'I2C SDA'], note: 'Same as SDA' },
    ])
  })

  it('reads columns lined up with spaces, as copied from a PDF, without a header row', () => {
    const r = ok(['1    PA5     GPIO, SPI1 SCK, LED', '2    PA6     GPIO, SPI1 MISO', '3    GND     Ground'].join('\n'))
    expect(labels(r)).toEqual(['PA5', 'PA6', 'GND'])
    expect(r.headers[0].pins[0].functions).toEqual(['GPIO', 'SPI1 SCK', 'LED'])
  })

  it('reads one pin per line with single spaces', () => {
    const r = ok('IO2 GPIO2, ADC2_CH2, PWM\nIO4 GPIO4\nGND')
    // "GND" alone is a pin with nothing listed, not a caption (captions sit above a header row).
    expect(labels(r)).toEqual(['IO2', 'IO4', 'GND'])
    expect(r.headers.flatMap((h) => h.pins).find((p) => p.label === 'IO2')?.functions).toEqual(['GPIO2', 'ADC2_CH2', 'PWM'])
  })

  it('adds Ground and Power from a type column', () => {
    const r = ok(['Name\tType\tFunction', 'G1\tG\t', '5V\tP\tSupply in'].join('\n'))
    expect(r.headers[0].pins[0].functions).toEqual(['Ground'])
    expect(r.headers[0].pins[1].functions).toEqual(['Supply in'])
  })

  it('skips rows without a pin name and says so', () => {
    const r = ok(['Name\tFunction', 'IO1\tGPIO1', '\tsomething', 'IO2\tGPIO2'].join('\n'))
    expect(labels(r)).toEqual(['IO1', 'IO2'])
    expect(r.skipped).toBe(1)
  })

  it('explains when there is nothing to read', () => {
    expect(parsePinTable('  \n ')).toEqual({ error: expect.stringMatching(/Paste/) })
  })
})
