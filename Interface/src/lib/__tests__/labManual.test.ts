import { describe, expect, it } from 'vitest'
import { outlineFoundContent, outlineFromManual, titleFromFileName } from '../labManual'

// Shaped like pdf.js output for a typical manual: a running header on every page,
// page numbers, a table of contents with dot leaders, then numbered sections.
const SECTIONED = `ECE 20007 – Lab 3
Thévenin Equivalent Circuits
Contents
1 Introduction ........ 1
2 Objectives ........ 1
3 Equipment ........ 2
4 Procedure ........ 2
4.1 Build the network in Figure 2 ........ 2
4.2 Measure the open-circuit voltage ........ 3
5 Report ........ 4
ECE 20007 Lab 3 manual
1
1 Introduction
A Thévenin equivalent replaces any linear network of sources and resistors with one voltage source in series with one resistor. In this lab you will measure the open-circuit voltage and the short-circuit current of a network. You will then check the equivalent against a load sweep and explain any difference.
2 Objectives
• Measure the open-circuit voltage and short-circuit current of a resistor
network
• Compute the Thévenin resistance and compare it with a direct DMM measurement
• Verify the equivalent by sweeping a load resistor
3 Equipment
Multi-output DC power supply
Digital multimeter (DMM)
Breadboard and jumper wires
Resistor kit (100 Ω to 100 kΩ)
ECE 20007 Lab 3 manual
2
4 Procedure
4.1 Build the network in Figure 2
Wire the circuit. Set the supply to 10 V and the current limit to 50 mA.
4.2 Measure the open-circuit voltage
Measure V_oc across terminals a-b with the DMM.
4.3 Measure the short-circuit current
4.4 Find R_th with the sources removed
5 V across R2 should match your prelab Thévenin prediction.
ECE 20007 Lab 3 manual
3
4.5 Sweep the load from 1 kΩ to 10 kΩ
6 Bonus: Norton equivalent
7 Report
1 Why does the measured R_th differ from the DMM reading?
`

const NUMBERED_PROCEDURE = `Lab 5: Op-Amp Amplifiers
Objectives:
1. Build an inverting amplifier with a gain of -10
2. Measure the output swing and compare it with the rails
Procedure
1. Connect the ±12 V supplies to pins 7 and 4 of the 741 op-amp.
2. Build the inverting amplifier with R1 = 1 kΩ and Rf = 10 kΩ.
3. Apply a 0.5 V peak sine at 1 kHz and record V_out on the oscilloscope.
4. Increase the input until the output clips.
Questions
1. Why does the output clip below the supply voltage?
2. What limits the slew rate of the 741?`

const MARKDOWN = `# Lab 4 — RC CIRCUITS
## Overview
Capacitors store charge, and a resistor sets how fast. You will charge and discharge a capacitor and read the time constant off the oscilloscope.
## Materials
- 10 µF capacitor
- 1 kΩ and 10 kΩ resistors
- Function generator
## Steps
### Charge the capacitor through R1
### Measure the time constant on the scope
### Discharge through R2 and compare`

describe('outlineFromManual', () => {
  it('reads a sectioned manual: title, summary, objectives, equipment and subsection steps', () => {
    const o = outlineFromManual(SECTIONED, 'lab3.pdf')
    expect(o.label).toBe('Lab 3 · Thévenin Equivalent Circuits')
    expect(o.summary).toMatch(/^A Thévenin equivalent replaces any linear network.*\.$/)
    expect(o.summary!.length).toBeLessThanOrEqual(300)
    expect(o.objectives).toEqual([
      'Measure the open-circuit voltage and short-circuit current of a resistor network',
      'Compute the Thévenin resistance and compare it with a direct DMM measurement',
      'Verify the equivalent by sweeping a load resistor',
    ])
    expect(o.equipment).toEqual(['Multi-output DC power supply', 'Digital multimeter (DMM)', 'Breadboard and jumper wires', 'Resistor kit (100 Ω to 100 kΩ)'])
    expect(o.steps).toEqual([
      'Build the network in Figure 2 (§4.1)',
      'Measure the open-circuit voltage (§4.2)',
      'Measure the short-circuit current (§4.3)',
      'Find R_th with the sources removed (§4.4)',
      'Sweep the load from 1 kΩ to 10 kΩ (§4.5)',
      'Bonus: Norton equivalent (§6)',
    ])
    expect(o.keyConcepts[0]).toBe('Thevenin equivalent')
    expect(o.keyConcepts).toContain('Current limiting')
    expect(outlineFoundContent(o)).toBe(true)
  })

  it('numbers plain procedure lists as steps and ignores questions after the procedure', () => {
    const o = outlineFromManual(NUMBERED_PROCEDURE, 'handout.pdf')
    expect(o.label).toBe('Lab 5 · Op-Amp Amplifiers')
    expect(o.objectives).toEqual(['Build an inverting amplifier with a gain of -10', 'Measure the output swing and compare it with the rails'])
    expect(o.steps).toEqual([
      'Connect the ±12 V supplies to pins 7 and 4 of the 741 op-amp (step 1)',
      'Build the inverting amplifier with R1 = 1 kΩ and Rf = 10 kΩ (step 2)',
      'Apply a 0.5 V peak sine at 1 kHz and record V_out on the… (step 3)',
      'Increase the input until the output clips (step 4)',
    ])
    expect(o.keyConcepts).toContain('Op-amp feedback')
  })

  it('reads Markdown headings and bullet lists', () => {
    const o = outlineFromManual(MARKDOWN, 'rc.md')
    expect(o.label).toBe('Lab 4 · RC Circuits')
    expect(o.summary).toMatch(/^Capacitors store charge/)
    expect(o.equipment).toEqual(['10 µF capacitor', '1 kΩ and 10 kΩ resistors', 'Function generator'])
    expect(o.steps).toEqual(['Charge the capacitor through R1', 'Measure the time constant on the scope', 'Discharge through R2 and compare'])
    expect(o.keyConcepts).toContain('RC time constant')
  })

  it('takes the summary from the paragraph under the title when there is no Introduction heading', () => {
    const md = [
      '# Lab 4 · Op-Amp Amplifiers',
      '',
      'Students build inverting and non-inverting amplifiers on a breadboard and measure gain with the oscilloscope.',
      '',
      '## Equipment',
      '- Oscilloscope',
      '',
      '## Procedure',
      '1. Wire the inverting amplifier.',
      '2. Measure the output.',
    ].join('\n')
    const o = outlineFromManual(md, 'op_amp_lab.md')
    expect(o.label).toBe('Lab 4 · Op-Amp Amplifiers')
    expect(o.summary).toBe('Students build inverting and non-inverting amplifiers on a breadboard and measure gain with the oscilloscope.')
  })

  it('leaves fields empty instead of guessing when the text has no structure', () => {
    const o = outlineFromManual('In this lab 2 resistors are used.\nMeasure them and write down what you see.', 'notes.txt')
    expect(o.label).toBe('Notes')
    expect(o.steps).toEqual([])
    expect(o.objectives).toEqual([])
    expect(o.equipment).toEqual([])
    expect(o.summary).toBeUndefined()
    expect(outlineFoundContent(o)).toBe(false)
  })
})

describe('titleFromFileName', () => {
  it('drops course codes and revision tags and keeps the lab number', () => {
    expect(titleFromFileName('ECE20007_Lab3_OpAmps_rev2.pdf')).toBe('Lab 3 · Op Amps')
    expect(titleFromFileName('lab-07-diodes-final.docx')).toBe('Lab 07 · Diodes')
  })
  it('title-cases a plain lowercase name', () => {
    expect(titleFromFileName('thevenin-equivalents.pdf')).toBe('Thevenin Equivalents')
  })
})
