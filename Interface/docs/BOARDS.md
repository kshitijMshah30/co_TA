# Microcontroller tab: one board per course

Courses that use a microcontroller (an ESP32 in one course, an STM32 or Arduino in another) get a
**Pinout** tab. Each course's TA sets the board in **Course setup → Microcontroller**; students in
that course see that board, nobody else's.

## What students get

Turned on with the **Microcontroller pinout** student tool (saving a board turns it on).

* The board **drawn from its pin data**: every header along its edge, pins in physical order,
  power and ground pins colored, and the USB connector so it matches the board in their hand.
* **Before you wire**: the warnings that matter at the bench (logic voltage, pins to leave alone, power rules).
* **Search**: an exact name (`GPIO2`, `D13`) lights up just that pin; part of a name (`adc1`, `flash`)
  lights up every pin that has it. A single match opens its details.
* **Filters** by what pins can do: Power, Ground, ADC, DAC, PWM, I2C, SPI, UART, Touch, Interrupt.
  Only the ones the board has are shown.
* **Pin details**: what it's called on the board, which header and position, everything it can do, and
  its note ("Input only", "Boot pin: …"). **Ask the TA about this pin** starts a chat message about it.
* **All pins** as a table, which is also how keyboard and screen-reader users reach every pin.

## How a TA adds the board (free)

Easiest first. None of these cost anything.

1. **Pick a built-in board** (`src/boards/builtIn.ts`). Nothing to upload or check. Today:
   ESP32-DevKitC V4, ESP32-S3-DevKitC-1, ESP32-C3-DevKitM-1, Adafruit ESP32 Feather V2,
   Adafruit HUZZAH32 (Feather V1), NodeMCU ESP8266 DevKit V1.0, Raspberry Pi Pico (also Pico W and
   Pico 2), Arduino Uno R3, and ST NUCLEO-F401RE (its Arduino-style headers only).
2. **Paste the board's pin table.** Most makers publish the pinout as a table on their website or in the
   user guide. The TA selects it, copies, and pastes it into **Paste a pin table**; every row becomes a pin
   (`src/boards/pinTable.ts`, no AI). It reads:
   * tables copied from a web page, Excel or Google Sheets (tab-separated), Markdown tables, CSV with a
     header row, and columns lined up with spaces (copied from a PDF);
   * the header row, to find the pin's name, number, type, functions and note columns
     (`No. | Name | Type | Function`, `Pin | Label | Description | Notes`, …);
   * a caption line above each table (`J2`, `Header Block J3`): two tables pasted together become two
     headers, on opposite edges;
   * a Type column like Espressif's: `G` adds Ground, `P` adds Power, `I` on a GPIO adds "Input only."
   After pasting, the editor says how it read each column. The TA checks the order in the preview
   (**Reverse order** flips a header listed bottom to top), adds the warnings, and saves.
3. **Type it in.** The same editor, empty.

### Optional and paid: let the AI read a PDF or picture

Off by default, in two places: build the app with `VITE_BOARD_AI=true` (shows the upload box) and start the
server with `BOARD_AI=1` and `ANTHROPIC_API_KEY` (the server refuses AI pinout reads otherwise, so a hidden
button isn't the only thing keeping the cost off). The TA uploads a PDF of the board's pinout pages or a picture of its pinout diagram,
the server sends it to Claude (`server/board-ai.mjs`), and the editor opens filled in with the file beside
it and a list of things to double-check; the TA must tick "I checked every pin" before saving. Every read is
billed to that key and capped by `BOARD_AI_MAX_PER_HOUR` (default 5), counted apart from lab-manual reading so
pinouts can't use up that budget. Pictures can be up to 5 MB and PDFs up to 100 pages (both checked in the
browser and again on the server). Tips: the board's
user guide works better than the chip's datasheet, and a screenshot of the official pinout diagram is often
the best input.

## The board data

Saved on the course profile as `board` (`src/boards/types.ts`), so it is in course files and the server's
`courses` table like everything else. Checked by `toBoard()` in `src/boards/board.ts` every time it is
read (storage, course file, AI): pins without a label and headers without pins are dropped, sizes are
capped (8 headers, 60 pins per header, 12 functions per pin), and the datasheet link must be `http(s)://`.

```jsonc
{
  "id": "esp32-devkitc-v4",
  "name": "ESP32-DevKitC V4",
  "chip": "ESP32-WROOM-32 module",
  "logicVoltage": "3.3 V. Pins are not 5 V tolerant.",
  "usbSide": "bottom",                       // left | right | top | bottom | ""
  "warnings": ["It’s a 3.3 V board: …"],     // "Before you wire"
  "keyFacts": ["Hold BOOT and press EN …"],  // "Good to know"
  "headers": [
    {
      "name": "J2 (left)",
      "side": "left",                        // left/right: pins top to bottom; top/bottom: left to right
      "pins": [{ "label": "VP", "functions": ["GPIO36", "ADC1_CH0"], "note": "Input only: …" }]
    }
  ],
  "datasheetUrl": "https://…",
  "source": "built-in",                      // built-in | ai | typed
  "sourceFile": ""                           // the uploaded file, for AI boards
}
```

## Adding a built-in board

Where the current boards came from, so the next one can follow the same path:

| Board | Pin order | Pin functions |
| --- | --- | --- |
| ESP32-DevKitC V4, ESP32-S3-DevKitC-1, ESP32-C3-DevKitM-1 | Espressif user guide header tables (J1/J2/J3) | same tables, plus the Arduino-ESP32 variant for default I2C/SPI pins |
| Adafruit Feather V2, HUZZAH32 | Adafruit's standard Feather header order | Adafruit "Pinouts" guide + Arduino-ESP32 variants `adafruit_feather_esp32_v2`, `feather_esp32` |
| NodeMCU ESP8266 | NodeMCU DevKit V1.0 instruction PDF | ESP8266 Arduino core variant `nodemcu` |
| Raspberry Pi Pico | Raspberry Pi pinout (pins 1–40) | same, plus the arduino-pico `rpipico` variant for defaults |
| Arduino Uno R3, NUCLEO-F401RE | Arduino Uno header layout (the Nucleo copies it) | Arduino docs; stm32duino `NUCLEO_F401RE` variant |

The Arduino "variant" files (`pins_arduino.h`) are the most reliable free source of GPIO numbers for
a board; the maker's user guide or pinout picture gives the physical order.

1. Add a `BoardProfile` to `src/boards/builtIn.ts`, written from the maker's own documentation, and link
   that page in `datasheetUrl`. List each header's pins in physical order with the labels printed on the board.
2. Add a test in `src/boards/__tests__/boards.test.ts` (pin counts per header, a few labels in order).
3. **Have a second person check it against the board** before merging. Students wire from it.

A board a TA uploaded and checked can become built-in the same way: download the course file
(Course setup → Download course file) and copy its `board` into `builtIn.ts`.

## Server API

```
POST /api/boards/extract   X-TA-Key or TA cookie
     {fileName, mediaType: "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: <base64>}
     {fileName, mediaType: "text/plain", text}
  -> 200 {board, problems}    board in the shape above (source "ai"); problems = what to double-check
     400 {field: "file"}      unsupported type or bad base64
     401/403 {field: "taKey"} not a TA
     422 {field: "ai"}        the AI found no pins, declined, or the file was refused (e.g. over 100 pages)
     429 {field: "ai"}        hourly AI limit reached
     501 {field: "ai"}        no Anthropic key on the server
```

## Not done yet

* The board isn't sent to the AI TA with students' questions. That needs a field in the Intelligence
  team's request contract (for example the board name and the selected pin), so agree it with them first.
* One board per course. A course whose labs use different boards would need a per-lab board.
* The uploaded file itself isn't kept after the board is saved (only the board data is).
