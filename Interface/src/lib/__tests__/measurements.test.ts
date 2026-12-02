import { describe, expect, it } from 'vitest'
import { entriesToMeasurements, mergeMeasurements, parseMeasurements } from '../measurements'

describe('parseMeasurements', () => {
  it('pulls the flow-doc example out of prose', () => {
    expect(parseMeasurements('Why is my DMM reading 0 mA?')).toEqual({ current: '0 mA' })
  })
  it('handles voltage, resistance, frequency and capacitance with prefixes', () => {
    expect(parseMeasurements('I see 2.9V across R2, R2 is 4.7 kΩ, drive is 1.5kHz with a 10 nF cap')).toEqual({
      voltage: '2.9 V',
      resistance: '4.7 kΩ',
      frequency: '1.5 kHz',
      capacitance: '10 nF',
    })
  })
  it('keeps repeated quantities with numbered keys', () => {
    expect(parseMeasurements('supply says 12 V but the rail reads 0 V')).toEqual({ voltage: '12 V', voltage_2: '0 V' })
  })
  it('normalizes unit spelling and the micro prefix', () => {
    expect(parseMeasurements('about 47 uF and 220 ohms')).toEqual({ capacitance: '47 µF', resistance: '220 Ω' })
  })
  it('ignores numbers without a unit and probe attenuation', () => {
    expect(parseMeasurements('Lab 3, R2, 10x probe, pin 6')).toEqual({})
  })
  it('handles negative rails', () => {
    expect(parseMeasurements('output sits at -12 V')).toEqual({ voltage: '-12 V' })
  })
})

describe('entriesToMeasurements / mergeMeasurements', () => {
  it('normalizes keys and drops blanks', () => {
    expect(entriesToMeasurements([
      { id: 'a', key: ' V out ', value: '3.3 V' },
      { id: 'b', key: '', value: '1 A' },
      { id: 'c', key: 'current', value: '  ' },
    ])).toEqual({ v_out: '3.3 V' })
  })
  it('typed values win over parsed ones; empty merge is undefined', () => {
    expect(mergeMeasurements({ current: '12 mA' }, { current: '0 mA', voltage: '5 V' })).toEqual({ current: '12 mA', voltage: '5 V' })
    expect(mergeMeasurements({}, {})).toBeUndefined()
  })
})
