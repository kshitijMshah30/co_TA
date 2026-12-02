/**
 * A course's microcontroller board, as data: its headers and what each pin does. The student's
 * Microcontroller tab draws the pinout from this (components/BoardTool.tsx), and the TA fills it
 * in Course setup by picking a built-in board, uploading the board's pinout for the AI to read, or
 * typing it. Saved on the course profile (courses/types.ts `board`). See docs/BOARDS.md.
 */

export type PinSide = 'left' | 'right' | 'top' | 'bottom'

export interface BoardPin {
  /** What is printed next to the pin on the board: "IO2", "D13", "3V3", "GND". */
  label: string
  /** Everything the pin can do, short names: ["GPIO2", "ADC2_CH2", "Touch2", "PWM"]. */
  functions: string[]
  /** The one thing to know before wiring it: "Input only", "Boot pin: …". Empty when none. */
  note: string
}

/** One row of pins along one edge of the board, listed in physical order. */
export interface BoardHeader {
  /** "J2", "Left header", "Digital". */
  name: string
  side: PinSide
  /**
   * Left and right headers: listed top to bottom. Top and bottom headers: left to right.
   * (As seen from above, with the board drawn the way `usbSide` says.)
   */
  pins: BoardPin[]
}

export interface BoardProfile {
  /** "esp32-devkitc-v4". Built-in boards keep their id, so Course setup can show which one is in use. */
  id: string
  /** "ESP32-DevKitC V4" */
  name: string
  /** "ESP32-WROOM-32 module" */
  chip: string
  /** "3.3 V. Pins are not 5 V tolerant." */
  logicVoltage: string
  /** Edge the USB connector is on, so students can match the drawing to the board in their hand. */
  usbSide: PinSide | ''
  /** Shown at the top of the tab under "Before you wire". */
  warnings: string[]
  /** Good to know: power options, current per pin, on-board buttons and LEDs. */
  keyFacts: string[]
  headers: BoardHeader[]
  /** Official datasheet or user guide (http/https only). */
  datasheetUrl: string
  /** How the TA made it: picked a built-in board, the AI read an upload, or typed it. */
  source: 'built-in' | 'ai' | 'typed'
  /** The uploaded file the AI read, when source is 'ai'. */
  sourceFile: string
}
