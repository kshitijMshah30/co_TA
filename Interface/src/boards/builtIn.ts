/**
 * Boards a TA can pick without uploading anything. Each one is written from the maker's own
 * documentation (linked in datasheetUrl) and should be checked by a second person before it ships:
 * students wire real boards from these. To add a board, add an entry and a test in
 * boards/__tests__/boards.test.ts. See docs/BOARDS.md.
 */
import type { BoardPin, BoardProfile } from './types'

const pin = (label: string, functions: string[], note = ''): BoardPin => ({ label, functions, note })

const FLASH = 'Used by the on-board flash memory. Don’t connect anything.'
const INPUT_ONLY = 'Input only: no output, no PWM, no internal pull-up/pull-down.'
const ADC2_WIFI = 'ADC2 doesn’t work while Wi-Fi is on; use an ADC1 pin (GPIO 32–39) for analog with Wi-Fi.'

/**
 * Espressif ESP32-DevKitC V4, headers J2 (left) and J3 (right), USB at the bottom, pins listed
 * top to bottom as in Espressif's user guide. GPIO 16/17 are only free on WROOM / SOLO-1 modules.
 */
export const ESP32_DEVKITC: BoardProfile = {
  id: 'esp32-devkitc-v4',
  name: 'ESP32-DevKitC V4',
  chip: 'ESP32-WROOM-32 module',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'bottom',
  warnings: [
    'It’s a 3.3 V board: never connect a 5 V signal to a GPIO pin.',
    'Power it from only one source: the USB port, or the 5V pin, or the 3V3 pin. Two at once can damage the board or the supply.',
    'GPIO 6–11 (CLK, D0–D3, CMD) are used by the flash memory. Leave them unconnected.',
    'GPIO 34, 35, 36 (VP) and 39 (VN) are input only.',
    'Boot pins GPIO 0, 2, 5, 12 and 15 set how the chip starts. Wiring them to something that pulls them high or low can stop uploads or booting.',
  ],
  keyFacts: [
    'Hold BOOT (GPIO 0) and press EN to put the board in download mode if uploading fails.',
    'EN is the reset pin: pulling it low restarts the chip.',
    'Keep the current from each pin low (around 12 mA). Drive LEDs through a resistor, and motors or relays through a transistor or driver.',
    ADC2_WIFI,
    'Every output-capable GPIO can make PWM (the LEDC peripheral), and I2C, SPI and UART can be moved to most pins. The defaults are listed on each pin.',
  ],
  headers: [
    {
      name: 'J2 (left)',
      side: 'left',
      pins: [
        pin('3V3', ['3.3 V power'], 'Power in or out at 3.3 V. Max 3.6 V.'),
        pin('EN', ['Reset (CHIP_PU)'], 'Pull low to reset the chip; the EN button does this.'),
        pin('VP', ['GPIO36', 'ADC1_CH0'], INPUT_ONLY),
        pin('VN', ['GPIO39', 'ADC1_CH3'], INPUT_ONLY),
        pin('IO34', ['GPIO34', 'ADC1_CH6'], INPUT_ONLY),
        pin('IO35', ['GPIO35', 'ADC1_CH7'], INPUT_ONLY),
        pin('IO32', ['GPIO32', 'ADC1_CH4', 'Touch9', 'PWM']),
        pin('IO33', ['GPIO33', 'ADC1_CH5', 'Touch8', 'PWM']),
        pin('IO25', ['GPIO25', 'ADC2_CH8', 'DAC1', 'PWM']),
        pin('IO26', ['GPIO26', 'ADC2_CH9', 'DAC2', 'PWM']),
        pin('IO27', ['GPIO27', 'ADC2_CH7', 'Touch7', 'PWM']),
        pin('IO14', ['GPIO14', 'ADC2_CH6', 'Touch6', 'HSPI SCK', 'PWM']),
        pin('IO12', ['GPIO12', 'ADC2_CH5', 'Touch5', 'HSPI MISO', 'PWM'], 'Boot pin: must be low at power-up or the chip may not start.'),
        pin('GND', ['Ground']),
        pin('IO13', ['GPIO13', 'ADC2_CH4', 'Touch4', 'HSPI MOSI', 'PWM']),
        pin('D2', ['GPIO9', 'Flash'], FLASH),
        pin('D3', ['GPIO10', 'Flash'], FLASH),
        pin('CMD', ['GPIO11', 'Flash'], FLASH),
        pin('5V', ['5 V power'], 'Power in at 5 V (or 5 V from USB). Not a logic level: never connect it to a GPIO.'),
      ],
    },
    {
      name: 'J3 (right)',
      side: 'right',
      pins: [
        pin('GND', ['Ground']),
        pin('IO23', ['GPIO23', 'VSPI MOSI', 'PWM']),
        pin('IO22', ['GPIO22', 'I2C SCL (default)', 'PWM']),
        pin('TX', ['GPIO1', 'U0TXD', 'PWM'], 'Serial to the computer (USB). Using it breaks uploads and Serial Monitor.'),
        pin('RX', ['GPIO3', 'U0RXD', 'PWM'], 'Serial from the computer (USB). Using it breaks uploads and Serial Monitor.'),
        pin('IO21', ['GPIO21', 'I2C SDA (default)', 'PWM']),
        pin('GND', ['Ground']),
        pin('IO19', ['GPIO19', 'VSPI MISO', 'PWM']),
        pin('IO18', ['GPIO18', 'VSPI SCK', 'PWM']),
        pin('IO5', ['GPIO5', 'VSPI CS', 'PWM'], 'Boot pin: keep it high at power-up.'),
        pin('IO17', ['GPIO17', 'UART2 TX', 'PWM'], 'Free on WROOM / SOLO-1 boards; used inside WROVER modules.'),
        pin('IO16', ['GPIO16', 'UART2 RX', 'PWM'], 'Free on WROOM / SOLO-1 boards; used inside WROVER modules.'),
        pin('IO4', ['GPIO4', 'ADC2_CH0', 'Touch0', 'PWM']),
        pin('IO0', ['GPIO0', 'ADC2_CH1', 'Touch1', 'PWM'], 'Boot pin (the BOOT button): low at power-up = download mode.'),
        pin('IO2', ['GPIO2', 'ADC2_CH2', 'Touch2', 'PWM'], 'Boot pin: leave it unconnected or low when uploading.'),
        pin('IO15', ['GPIO15', 'ADC2_CH3', 'Touch3', 'HSPI CS', 'PWM'], 'Boot pin: keep it high at power-up.'),
        pin('D1', ['GPIO8', 'Flash'], FLASH),
        pin('D0', ['GPIO7', 'Flash'], FLASH),
        pin('CLK', ['GPIO6', 'Flash'], FLASH),
      ],
    },
  ],
  datasheetUrl: 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html',
  source: 'built-in',
  sourceFile: '',
}

const PWM_NOTE = 'PWM (~ on the board) with analogWrite().'

/**
 * Arduino Uno R3, seen from above with the USB and power jacks on the left. Top header left to
 * right (SCL … D0), bottom headers left to right (power, then A0–A5).
 */
export const ARDUINO_UNO: BoardProfile = {
  id: 'arduino-uno-r3',
  name: 'Arduino Uno R3',
  chip: 'ATmega328P',
  logicVoltage: '5 V. 3.3 V parts may need a level shifter.',
  usbSide: 'left',
  warnings: [
    'D0 and D1 are the USB serial pins. Anything wired to them can stop uploads and Serial Monitor.',
    'Keep the current from each pin under 20 mA (40 mA is the absolute maximum, 200 mA for the whole chip). Drive motors and relays through a transistor or driver.',
    'Never connect VIN or 5V straight to GND: it shorts the supply.',
    'Signals from 3.3 V parts are fine as inputs, but 5 V outputs can damage 3.3 V parts.',
  ],
  keyFacts: [
    'Power from USB, the barrel jack (7–12 V), or VIN (7–12 V).',
    'The 3.3V pin gives at most 50 mA.',
    'D13 also drives the on-board LED marked L.',
    'Interrupts with attachInterrupt() work on D2 and D3 only.',
    'A0–A5 also work as digital pins.',
  ],
  headers: [
    {
      name: 'Digital (top)',
      side: 'top',
      pins: [
        pin('SCL', ['I2C SCL'], 'Same signal as A5.'),
        pin('SDA', ['I2C SDA'], 'Same signal as A4.'),
        pin('AREF', ['Analog reference'], 'Only connect a reference voltage (0–5 V), and call analogReference(EXTERNAL) first.'),
        pin('GND', ['Ground']),
        pin('D13', ['Digital I/O', 'SPI SCK', 'LED L']),
        pin('D12', ['Digital I/O', 'SPI MISO']),
        pin('D11', ['Digital I/O', 'PWM', 'SPI MOSI'], PWM_NOTE),
        pin('D10', ['Digital I/O', 'PWM', 'SPI SS'], PWM_NOTE),
        pin('D9', ['Digital I/O', 'PWM'], PWM_NOTE),
        pin('D8', ['Digital I/O']),
        pin('D7', ['Digital I/O']),
        pin('D6', ['Digital I/O', 'PWM'], PWM_NOTE),
        pin('D5', ['Digital I/O', 'PWM'], PWM_NOTE),
        pin('D4', ['Digital I/O']),
        pin('D3', ['Digital I/O', 'PWM', 'Interrupt 1'], PWM_NOTE),
        pin('D2', ['Digital I/O', 'Interrupt 0']),
        pin('D1', ['Digital I/O', 'TX (serial)'], 'USB serial. Leave it free while uploading.'),
        pin('D0', ['Digital I/O', 'RX (serial)'], 'USB serial. Leave it free while uploading.'),
      ],
    },
    {
      name: 'Power (bottom)',
      side: 'bottom',
      pins: [
        pin('IOREF', ['Logic level (5 V)'], 'Tells shields the board’s logic level. Not a power source.'),
        pin('RESET', ['Reset'], 'Pull low to restart the board.'),
        pin('3.3V', ['3.3 V power'], 'At most 50 mA.'),
        pin('5V', ['5 V power']),
        pin('GND', ['Ground']),
        pin('GND', ['Ground']),
        pin('VIN', ['Power in (7–12 V)'], 'Input from the barrel jack or an external 7–12 V supply.'),
      ],
    },
    {
      name: 'Analog (bottom)',
      side: 'bottom',
      pins: [
        pin('A0', ['Analog in (ADC)', 'Digital I/O']),
        pin('A1', ['Analog in (ADC)', 'Digital I/O']),
        pin('A2', ['Analog in (ADC)', 'Digital I/O']),
        pin('A3', ['Analog in (ADC)', 'Digital I/O']),
        pin('A4', ['Analog in (ADC)', 'Digital I/O', 'I2C SDA'], 'Same signal as SDA on the top header.'),
        pin('A5', ['Analog in (ADC)', 'Digital I/O', 'I2C SCL'], 'Same signal as SCL on the top header.'),
      ],
    },
  ],
  datasheetUrl: 'https://docs.arduino.cc/hardware/uno-rev3/',
  source: 'built-in',
  sourceFile: '',
}

const ESP32_33V = 'It’s a 3.3 V board: never connect a 5 V signal to a GPIO pin.'
const FEATHER_ADC2 = 'ADC2 pins (A0, A1, A5, 12, 13, 14, 15, 27) don’t read analog while Wi-Fi is on.'

/**
 * Adafruit ESP32 Feather V2 (ESP32-PICO-MINI-02, USB-C), USB at the top. Long header on the left,
 * short header on the right, top to bottom, in Adafruit's standard Feather order. GPIO numbers from
 * Adafruit's pinout guide and the Arduino-ESP32 variant adafruit_feather_esp32_v2.
 */
export const FEATHER_ESP32_V2: BoardProfile = {
  id: 'adafruit-feather-esp32-v2',
  name: 'Adafruit ESP32 Feather V2',
  chip: 'ESP32-PICO-MINI-02',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'top',
  warnings: [
    ESP32_33V,
    'A2, A3, A4 and 37 are input only.',
    FEATHER_ADC2,
    'Pin 12 must be low at power-on or reset, or the board may not start.',
    'Pin numbers changed from the original Feather ESP32 (HUZZAH32): use the V2 numbers or the names (SDA, SCK, …) in code.',
  ],
  keyFacts: [
    'The red LED is on pin 13 (set it high to turn it on).',
    'The NeoPixel is on GPIO 0; GPIO 2 powers it and the STEMMA QT connector.',
    'The button next to the USB port is GPIO 38 (input only, pulled up).',
    'Battery voltage: read GPIO 35 and multiply by 2.',
    'The 3V pin gives up to 500 mA peak, shared with the ESP32 itself.',
  ],
  headers: [
    {
      name: 'Long header',
      side: 'left',
      pins: [
        pin('RST', ['Reset'], 'Connect to GND to reset the board.'),
        pin('3V', ['3.3 V power'], '3.3 V out from the regulator.'),
        pin('NC', ['Not connected']),
        pin('GND', ['Ground']),
        pin('A0', ['GPIO26', 'ADC2', 'DAC2', 'PWM']),
        pin('A1', ['GPIO25', 'ADC2', 'DAC1', 'PWM']),
        pin('A2', ['GPIO34', 'ADC1'], 'Input only.'),
        pin('A3', ['GPIO39', 'ADC1'], 'Input only.'),
        pin('A4', ['GPIO36', 'ADC1'], 'Input only.'),
        pin('A5', ['GPIO4', 'ADC2', 'Touch0', 'PWM']),
        pin('SCK', ['GPIO5', 'SPI SCK', 'PWM']),
        pin('MO', ['GPIO19', 'SPI MOSI', 'PWM']),
        pin('MI', ['GPIO21', 'SPI MISO', 'PWM']),
        pin('RX', ['GPIO7', 'UART RX (Serial1)', 'PWM'], 'Not the USB serial used for uploads.'),
        pin('TX', ['GPIO8', 'UART TX (Serial1)', 'PWM'], 'Not the USB serial used for uploads.'),
        pin('37', ['GPIO37', 'ADC1'], 'Input only.'),
      ],
    },
    {
      name: 'Short header',
      side: 'right',
      pins: [
        pin('BAT', ['Battery power'], 'LiPo battery + (JST jack).'),
        pin('EN', ['Enable (regulator)'], 'Connect to GND to turn the 3.3 V regulator off.'),
        pin('USB', ['5 V power'], '5 V from the USB-C port. Never connect it to a GPIO.'),
        pin('13', ['GPIO13', 'ADC2', 'Touch4', 'PWM'], 'Also lights the red LED.'),
        pin('12', ['GPIO12', 'ADC2', 'Touch5', 'PWM'], 'Boot pin: must be low at power-on or reset.'),
        pin('27', ['GPIO27', 'ADC2', 'Touch7', 'PWM']),
        pin('33', ['GPIO33', 'ADC1', 'Touch8', 'PWM']),
        pin('15', ['GPIO15', 'ADC2', 'Touch3', 'PWM'], 'May output PWM during boot.'),
        pin('32', ['GPIO32', 'ADC1', 'Touch9', 'PWM']),
        pin('14', ['GPIO14', 'ADC2', 'Touch6', 'PWM'], 'May output PWM during boot.'),
        pin('SCL', ['GPIO20', 'I2C SCL', 'PWM'], 'Same I2C as the STEMMA QT connector.'),
        pin('SDA', ['GPIO22', 'I2C SDA', 'PWM'], 'Same I2C as the STEMMA QT connector.'),
      ],
    },
  ],
  datasheetUrl: 'https://learn.adafruit.com/adafruit-esp32-feather-v2/pinouts',
  source: 'built-in',
  sourceFile: '',
}

/**
 * Adafruit HUZZAH32 – ESP32 Feather (the original, ESP32-WROOM-32, micro-USB), USB at the top.
 * Same header layout as the V2; GPIO numbers from Adafruit's guide and the Arduino-ESP32 variant feather_esp32.
 */
export const FEATHER_HUZZAH32: BoardProfile = {
  id: 'adafruit-huzzah32-feather',
  name: 'Adafruit HUZZAH32 – ESP32 Feather',
  chip: 'ESP32-WROOM-32',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'top',
  warnings: [ESP32_33V, 'A2, A3 and A4 are input only.', FEATHER_ADC2, 'I2C (SDA/SCL) has no pull-up resistors on the board: add them for I2C devices.', 'Pin 12 has a pull-down and is a boot pin: keep it low at power-on.'],
  keyFacts: ['The red LED next to the USB port is on pin 13.', 'Battery voltage: read A13 (GPIO 35) and multiply by 2.', 'RX/TX are Serial1, separate from the USB serial used for uploads.'],
  headers: [
    {
      name: 'Long header',
      side: 'left',
      pins: [
        pin('RST', ['Reset'], 'Connect to GND to reset the board.'),
        pin('3V', ['3.3 V power'], '3.3 V out from the regulator.'),
        pin('NC', ['Not connected']),
        pin('GND', ['Ground']),
        pin('A0', ['GPIO26', 'ADC2', 'DAC2', 'PWM']),
        pin('A1', ['GPIO25', 'ADC2', 'DAC1', 'PWM']),
        pin('A2', ['GPIO34', 'ADC1'], 'Input only.'),
        pin('A3', ['GPIO39', 'ADC1'], 'Input only.'),
        pin('A4', ['GPIO36', 'ADC1'], 'Input only.'),
        pin('A5', ['GPIO4', 'ADC2', 'Touch0', 'PWM']),
        pin('SCK', ['GPIO5', 'SPI SCK', 'PWM'], 'Boot pin: keep it high at power-up.'),
        pin('MO', ['GPIO18', 'SPI MOSI', 'PWM']),
        pin('MI', ['GPIO19', 'SPI MISO', 'PWM']),
        pin('RX', ['GPIO16', 'UART RX (Serial1)', 'PWM'], 'Not connected to the USB serial.'),
        pin('TX', ['GPIO17', 'UART TX (Serial1)', 'PWM'], 'Not connected to the USB serial.'),
        pin('21', ['GPIO21', 'PWM']),
      ],
    },
    {
      name: 'Short header',
      side: 'right',
      pins: [
        pin('BAT', ['Battery power'], 'LiPo battery + (JST jack).'),
        pin('EN', ['Enable (regulator)'], 'Connect to GND to turn the 3.3 V regulator off.'),
        pin('USB', ['5 V power'], '5 V from the USB port. Never connect it to a GPIO.'),
        pin('13', ['GPIO13', 'ADC2', 'Touch4', 'PWM'], 'Also lights the red LED.'),
        pin('12', ['GPIO12', 'ADC2', 'Touch5', 'PWM'], 'Boot pin with a pull-down: use it as an output, keep it low at power-on.'),
        pin('27', ['GPIO27', 'ADC2', 'Touch7', 'PWM']),
        pin('33', ['GPIO33', 'ADC1', 'Touch8', 'PWM']),
        pin('15', ['GPIO15', 'ADC2', 'Touch3', 'PWM'], 'Boot pin: keep it high at power-up.'),
        pin('32', ['GPIO32', 'ADC1', 'Touch9', 'PWM']),
        pin('14', ['GPIO14', 'ADC2', 'Touch6', 'PWM']),
        pin('SCL', ['GPIO22', 'I2C SCL', 'PWM'], 'No pull-up on the board: add one.'),
        pin('SDA', ['GPIO23', 'I2C SDA', 'PWM'], 'No pull-up on the board: add one.'),
      ],
    },
  ],
  datasheetUrl: 'https://learn.adafruit.com/adafruit-huzzah32-esp32-feather/pinouts',
  source: 'built-in',
  sourceFile: '',
}

const S3_OCTAL = 'Used inside modules with octal flash/PSRAM (WROOM-1 N…R8, WROOM-2): leave free on those boards.'

/**
 * Espressif ESP32-S3-DevKitC-1 v1.1, headers J1 (left) and J3 (right), USB ports at the bottom,
 * pins top to bottom as in Espressif's user guide. Board labels are the GPIO numbers.
 */
export const ESP32_S3_DEVKITC: BoardProfile = {
  id: 'esp32-s3-devkitc-1',
  name: 'ESP32-S3-DevKitC-1',
  chip: 'ESP32-S3-WROOM-1 module',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'bottom',
  warnings: [
    ESP32_33V,
    'Power it from only one source: a USB port, or the 5V pin, or the 3V3 pin.',
    'GPIO 19 and 20 are the USB port’s D− and D+: leave them free if you use the USB port marked USB.',
    'Boot pins GPIO 0, 3, 45 and 46 set how the chip starts. Don’t pull them high or low at power-up.',
    'On boards with octal PSRAM, GPIO 35, 36 and 37 are used inside the module.',
  ],
  keyFacts: [
    'The RGB LED is on GPIO 38 (GPIO 48 on the older v1.0 board).',
    'Hold BOOT (GPIO 0) and press RST to enter download mode if uploading fails.',
    'Arduino defaults: I2C SDA 8, SCL 9; SPI SCK 12, MISO 13, MOSI 11, CS 10; Serial TX 43, RX 44.',
    'ADC2 (GPIO 11–20) doesn’t read analog while Wi-Fi is on; use ADC1 (GPIO 1–10).',
    'Almost every GPIO can make PWM, and I2C, SPI and UART can be moved to most pins.',
  ],
  headers: [
    {
      name: 'J1 (left)',
      side: 'left',
      pins: [
        pin('3V3', ['3.3 V power']),
        pin('3V3', ['3.3 V power']),
        pin('RST', ['Reset (EN)'], 'Pull low to reset the chip.'),
        pin('4', ['GPIO4', 'ADC1_CH3', 'Touch4', 'PWM']),
        pin('5', ['GPIO5', 'ADC1_CH4', 'Touch5', 'PWM']),
        pin('6', ['GPIO6', 'ADC1_CH5', 'Touch6', 'PWM']),
        pin('7', ['GPIO7', 'ADC1_CH6', 'Touch7', 'PWM']),
        pin('15', ['GPIO15', 'ADC2_CH4', 'U0RTS', 'PWM']),
        pin('16', ['GPIO16', 'ADC2_CH5', 'U0CTS', 'PWM']),
        pin('17', ['GPIO17', 'ADC2_CH6', 'U1TXD', 'PWM']),
        pin('18', ['GPIO18', 'ADC2_CH7', 'U1RXD', 'PWM']),
        pin('8', ['GPIO8', 'ADC1_CH7', 'Touch8', 'I2C SDA (Arduino default)', 'PWM']),
        pin('3', ['GPIO3', 'ADC1_CH2', 'Touch3', 'PWM'], 'Boot pin: leave it floating at power-up.'),
        pin('46', ['GPIO46'], 'Boot pin: keep it low or floating at power-up.'),
        pin('9', ['GPIO9', 'ADC1_CH8', 'Touch9', 'I2C SCL (Arduino default)', 'PWM']),
        pin('10', ['GPIO10', 'ADC1_CH9', 'Touch10', 'SPI CS (Arduino default)', 'PWM']),
        pin('11', ['GPIO11', 'ADC2_CH0', 'Touch11', 'SPI MOSI (Arduino default)', 'PWM']),
        pin('12', ['GPIO12', 'ADC2_CH1', 'Touch12', 'SPI SCK (Arduino default)', 'PWM']),
        pin('13', ['GPIO13', 'ADC2_CH2', 'Touch13', 'SPI MISO (Arduino default)', 'PWM']),
        pin('14', ['GPIO14', 'ADC2_CH3', 'Touch14', 'PWM']),
        pin('5V', ['5 V power'], 'Power in at 5 V. Never connect it to a GPIO.'),
        pin('G', ['Ground']),
      ],
    },
    {
      name: 'J3 (right)',
      side: 'right',
      pins: [
        pin('G', ['Ground']),
        pin('TX', ['GPIO43', 'U0TXD', 'PWM'], 'Serial to the computer (USB-to-UART port).'),
        pin('RX', ['GPIO44', 'U0RXD', 'PWM'], 'Serial from the computer (USB-to-UART port).'),
        pin('1', ['GPIO1', 'ADC1_CH0', 'Touch1', 'PWM']),
        pin('2', ['GPIO2', 'ADC1_CH1', 'Touch2', 'PWM']),
        pin('42', ['GPIO42', 'MTMS', 'PWM'], 'JTAG pin; free unless you debug over JTAG.'),
        pin('41', ['GPIO41', 'MTDI', 'PWM'], 'JTAG pin; free unless you debug over JTAG.'),
        pin('40', ['GPIO40', 'MTDO', 'PWM'], 'JTAG pin; free unless you debug over JTAG.'),
        pin('39', ['GPIO39', 'MTCK', 'PWM'], 'JTAG pin; free unless you debug over JTAG.'),
        pin('38', ['GPIO38', 'RGB LED', 'PWM'], 'Drives the on-board RGB LED (v1.1).'),
        pin('37', ['GPIO37', 'PWM'], S3_OCTAL),
        pin('36', ['GPIO36', 'PWM'], S3_OCTAL),
        pin('35', ['GPIO35', 'PWM'], S3_OCTAL),
        pin('0', ['GPIO0', 'PWM'], 'Boot pin (the BOOT button): low at power-up = download mode.'),
        pin('45', ['GPIO45'], 'Boot pin: keep it low or floating at power-up.'),
        pin('48', ['GPIO48', 'PWM'], 'Drives the RGB LED on the older v1.0 board.'),
        pin('47', ['GPIO47', 'PWM']),
        pin('21', ['GPIO21', 'PWM']),
        pin('20', ['GPIO20', 'ADC2_CH9', 'USB D+', 'PWM'], 'USB D+ for the port marked USB: leave free if you use it.'),
        pin('19', ['GPIO19', 'ADC2_CH8', 'USB D−', 'PWM'], 'USB D− for the port marked USB: leave free if you use it.'),
        pin('G', ['Ground']),
        pin('G', ['Ground']),
      ],
    },
  ],
  datasheetUrl: 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html',
  source: 'built-in',
  sourceFile: '',
}

/**
 * Espressif ESP32-C3-DevKitM-1, headers J1 (left) and J3 (right), USB at the bottom, pins top to
 * bottom as in Espressif's user guide.
 */
export const ESP32_C3_DEVKITM: BoardProfile = {
  id: 'esp32-c3-devkitm-1',
  name: 'ESP32-C3-DevKitM-1',
  chip: 'ESP32-C3-MINI-1 module',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'bottom',
  warnings: [
    ESP32_33V,
    'Boot pins GPIO 2, 8 and 9 set how the chip starts. Don’t pull them low at power-up.',
    'GPIO 18 and 19 are USB D− and D+.',
    'TX (GPIO 21) and RX (GPIO 20) are the serial port to the computer. Using them breaks uploads and Serial Monitor.',
  ],
  keyFacts: [
    'The RGB LED is on GPIO 8.',
    'The BOOT button is GPIO 9: hold it and press RST to enter download mode.',
    'Arduino defaults: I2C SDA 8, SCL 9; SPI SCK 4, MISO 5, MOSI 6, CS 7.',
    'Use ADC1 (GPIO 0–4) for analog; ADC2 (GPIO 5) isn’t reliable.',
    'Every GPIO can make PWM, and I2C, SPI and UART can be moved to most pins.',
  ],
  headers: [
    {
      name: 'J1 (left)',
      side: 'left',
      pins: [
        pin('GND', ['Ground']),
        pin('3V3', ['3.3 V power']),
        pin('3V3', ['3.3 V power']),
        pin('IO2', ['GPIO2', 'ADC1_CH2', 'PWM'], 'Boot pin: keep it high at power-up.'),
        pin('IO3', ['GPIO3', 'ADC1_CH3', 'PWM']),
        pin('GND', ['Ground']),
        pin('RST', ['Reset (CHIP_PU)'], 'Pull low to reset the chip.'),
        pin('GND', ['Ground']),
        pin('IO0', ['GPIO0', 'ADC1_CH0', 'PWM']),
        pin('IO1', ['GPIO1', 'ADC1_CH1', 'PWM']),
        pin('IO10', ['GPIO10', 'PWM']),
        pin('GND', ['Ground']),
        pin('5V', ['5 V power'], 'Power in at 5 V. Never connect it to a GPIO.'),
        pin('5V', ['5 V power'], 'Power in at 5 V. Never connect it to a GPIO.'),
        pin('GND', ['Ground']),
      ],
    },
    {
      name: 'J3 (right)',
      side: 'right',
      pins: [
        pin('GND', ['Ground']),
        pin('TX', ['GPIO21', 'U0TXD', 'PWM'], 'Serial to the computer (USB).'),
        pin('RX', ['GPIO20', 'U0RXD', 'PWM'], 'Serial from the computer (USB).'),
        pin('GND', ['Ground']),
        pin('IO9', ['GPIO9', 'I2C SCL (Arduino default)', 'PWM'], 'Boot pin (the BOOT button): low at power-up = download mode.'),
        pin('IO8', ['GPIO8', 'I2C SDA (Arduino default)', 'RGB LED', 'PWM'], 'Boot pin, and drives the RGB LED.'),
        pin('GND', ['Ground']),
        pin('IO7', ['GPIO7', 'SPI CS (Arduino default)', 'PWM']),
        pin('IO6', ['GPIO6', 'SPI MOSI (Arduino default)', 'PWM']),
        pin('IO5', ['GPIO5', 'ADC2_CH0', 'SPI MISO (Arduino default)', 'PWM']),
        pin('IO4', ['GPIO4', 'ADC1_CH4', 'SPI SCK (Arduino default)', 'PWM']),
        pin('GND', ['Ground']),
        pin('IO18', ['GPIO18', 'USB D−', 'PWM'], 'USB D−: leave free if you use the USB port.'),
        pin('IO19', ['GPIO19', 'USB D+', 'PWM'], 'USB D+: leave free if you use the USB port.'),
        pin('GND', ['Ground']),
      ],
    },
  ],
  datasheetUrl: 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c3/esp32-c3-devkitm-1/user_guide.html',
  source: 'built-in',
  sourceFile: '',
}

/** RP2040 pin functions, from the Pico pinout (SPI / I2C / UART), plus PWM on every GP pin. */
const gp = (n: number, spi: string, i2c: string, uart: string, note = '') => pin(`GP${n}`, [`GPIO${n}`, spi, i2c, uart, 'PWM'], note)

/**
 * Raspberry Pi Pico (also Pico W and Pico 2: same header), USB at the top. Pins 1–20 down the
 * left, pins 40–21 down the right, as on the Raspberry Pi pinout. Labels are as printed (GP0, …).
 */
export const RASPBERRY_PI_PICO: BoardProfile = {
  id: 'raspberry-pi-pico',
  name: 'Raspberry Pi Pico',
  chip: 'RP2040 · Pico 2: RP2350',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'top',
  warnings: [
    'It’s a 3.3 V board: never connect a 5 V signal to a GP pin.',
    'VBUS is 5 V straight from USB. Never connect it to a GP pin.',
    'Analog inputs (GP26–GP28) read 0–3.3 V only.',
    'Keep the current from each pin low (a few mA); drive motors and relays through a transistor or driver.',
  ],
  keyFacts: [
    'The on-board LED is GP25 on the Pico (on the Pico W it’s "LED", wired to the Wi-Fi chip).',
    'Hold BOOTSEL while plugging in USB to copy a .uf2 file onto the board.',
    'Power from USB, or 1.8–5.5 V into VSYS. 3V3(OUT) can power small 3.3 V parts.',
    'Every GP pin can make PWM, and the SPI, I2C and UART pins shown are the choices; you pick which in code.',
    'Arduino (Earle Philhower core) defaults: Serial1 GP0/GP1, I2C GP4 (SDA)/GP5 (SCL), SPI GP16–GP19.',
  ],
  headers: [
    {
      name: 'Pins 1–20 (left)',
      side: 'left',
      pins: [
        gp(0, 'SPI0 RX', 'I2C0 SDA', 'UART0 TX'),
        gp(1, 'SPI0 CSn', 'I2C0 SCL', 'UART0 RX'),
        pin('GND', ['Ground']),
        gp(2, 'SPI0 SCK', 'I2C1 SDA', 'UART0 CTS'),
        gp(3, 'SPI0 TX', 'I2C1 SCL', 'UART0 RTS'),
        gp(4, 'SPI0 RX', 'I2C0 SDA', 'UART1 TX'),
        gp(5, 'SPI0 CSn', 'I2C0 SCL', 'UART1 RX'),
        pin('GND', ['Ground']),
        gp(6, 'SPI0 SCK', 'I2C1 SDA', 'UART1 CTS'),
        gp(7, 'SPI0 TX', 'I2C1 SCL', 'UART1 RTS'),
        gp(8, 'SPI1 RX', 'I2C0 SDA', 'UART1 TX'),
        gp(9, 'SPI1 CSn', 'I2C0 SCL', 'UART1 RX'),
        pin('GND', ['Ground']),
        gp(10, 'SPI1 SCK', 'I2C1 SDA', 'UART1 CTS'),
        gp(11, 'SPI1 TX', 'I2C1 SCL', 'UART1 RTS'),
        gp(12, 'SPI1 RX', 'I2C0 SDA', 'UART0 TX'),
        gp(13, 'SPI1 CSn', 'I2C0 SCL', 'UART0 RX'),
        pin('GND', ['Ground']),
        gp(14, 'SPI1 SCK', 'I2C1 SDA', 'UART0 CTS'),
        gp(15, 'SPI1 TX', 'I2C1 SCL', 'UART0 RTS'),
      ],
    },
    {
      name: 'Pins 40–21 (right)',
      side: 'right',
      pins: [
        pin('VBUS', ['5 V power'], '5 V from USB. Never connect it to a GP pin.'),
        pin('VSYS', ['Power in (1.8–5.5 V)'], 'Main power input; about 5 V when on USB.'),
        pin('GND', ['Ground']),
        pin('3V3_EN', ['3.3 V enable'], 'Connect to GND to turn the 3.3 V supply off.'),
        pin('3V3(OUT)', ['3.3 V power'], '3.3 V out for small parts.'),
        pin('ADC_VREF', ['ADC reference']),
        pin('GP28', ['GPIO28', 'ADC2', 'SPI1 RX', 'I2C0 SDA', 'UART0 TX', 'PWM']),
        pin('AGND', ['Ground'], 'Ground for the analog inputs.'),
        pin('GP27', ['GPIO27', 'ADC1', 'SPI1 TX', 'I2C1 SCL', 'UART1 RTS', 'PWM']),
        pin('GP26', ['GPIO26', 'ADC0', 'SPI1 SCK', 'I2C1 SDA', 'UART1 CTS', 'PWM']),
        pin('RUN', ['Reset'], 'Connect to GND to reset the board.'),
        gp(22, 'SPI0 SCK', 'I2C1 SDA', 'UART1 CTS'),
        pin('GND', ['Ground']),
        gp(21, 'SPI0 CSn', 'I2C0 SCL', 'UART1 RX'),
        gp(20, 'SPI0 RX', 'I2C0 SDA', 'UART1 TX'),
        gp(19, 'SPI0 TX', 'I2C1 SCL', 'UART0 RTS'),
        gp(18, 'SPI0 SCK', 'I2C1 SDA', 'UART0 CTS'),
        pin('GND', ['Ground']),
        gp(17, 'SPI0 CSn', 'I2C0 SCL', 'UART0 RX'),
        gp(16, 'SPI0 RX', 'I2C0 SDA', 'UART0 TX'),
      ],
    },
  ],
  datasheetUrl: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf',
  source: 'built-in',
  sourceFile: '',
}

/**
 * NodeMCU DevKit V1.0 (ESP8266, ESP-12E), antenna at the top and USB at the bottom. Labels as printed;
 * GPIO numbers from the ESP8266 Arduino core's nodemcu variant (D0 = GPIO16 … D8 = GPIO15).
 */
export const NODEMCU_ESP8266: BoardProfile = {
  id: 'nodemcu-esp8266-v1',
  name: 'NodeMCU ESP8266 DevKit V1.0',
  chip: 'ESP8266 (ESP-12E module)',
  logicVoltage: '3.3 V. Pins are not 5 V tolerant.',
  usbSide: 'bottom',
  warnings: [
    'It’s a 3.3 V board: never connect a 5 V signal to a pin.',
    'D3 (GPIO0) and D4 (GPIO2) must be high at power-up, and D8 (GPIO15) low, or the board won’t start or upload.',
    'SD2, SD3, SD1, CMD, SD0 and CLK are the flash memory pins. Leave them unconnected.',
    'RX and TX are the USB serial: anything wired to them can stop uploads and Serial Monitor.',
    'There is only one analog input (A0), 0–3.3 V on this board.',
  ],
  keyFacts: [
    'Use the D numbers in Arduino code (D1, D2, …); they are not the GPIO numbers.',
    'Arduino defaults: I2C SDA D2 (GPIO4), SCL D1 (GPIO5); SPI SCK D5, MISO D6, MOSI D7, CS D8.',
    'The module’s blue LED is on D4 (GPIO2), and the board’s LED on D0 (GPIO16); both light when the pin is low.',
    'D0 (GPIO16) can’t do PWM or interrupts; wire it to RST to wake from deep sleep.',
    'VIN takes 5 V (or use USB).',
  ],
  headers: [
    {
      name: 'Left header',
      side: 'left',
      pins: [
        pin('A0', ['ADC0'], 'Analog in, 0–3.3 V on this board.'),
        pin('RSV', ['Reserved'], 'Not used.'),
        pin('RSV', ['Reserved'], 'Not used.'),
        pin('SD3', ['GPIO10', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('SD2', ['GPIO9', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('SD1', ['GPIO8', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('CMD', ['GPIO11', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('SD0', ['GPIO7', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('CLK', ['GPIO6', 'Flash'], 'Flash memory pin. Don’t connect anything.'),
        pin('GND', ['Ground']),
        pin('3V3', ['3.3 V power']),
        pin('EN', ['Enable'], 'Pull low to turn the chip off.'),
        pin('RST', ['Reset'], 'Pull low to reset.'),
        pin('GND', ['Ground']),
        pin('VIN', ['5 V power'], 'Power in at 5 V. Never connect it to a GPIO.'),
      ],
    },
    {
      name: 'Right header',
      side: 'right',
      pins: [
        pin('D0', ['GPIO16', 'Wake'], 'No PWM or interrupts. Board LED (lights when low).'),
        pin('D1', ['GPIO5', 'I2C SCL (default)', 'PWM']),
        pin('D2', ['GPIO4', 'I2C SDA (default)', 'PWM']),
        pin('D3', ['GPIO0', 'PWM'], 'Boot pin (FLASH button): must be high at power-up.'),
        pin('D4', ['GPIO2', 'UART1 TX', 'PWM'], 'Boot pin: must be high at power-up. Blue LED (lights when low).'),
        pin('3V3', ['3.3 V power']),
        pin('GND', ['Ground']),
        pin('D5', ['GPIO14', 'SPI SCK', 'PWM']),
        pin('D6', ['GPIO12', 'SPI MISO', 'PWM']),
        pin('D7', ['GPIO13', 'SPI MOSI', 'PWM']),
        pin('D8', ['GPIO15', 'SPI CS', 'PWM'], 'Boot pin: must be low at power-up.'),
        pin('RX', ['GPIO3', 'UART0 RX'], 'USB serial. Leave it free while uploading.'),
        pin('TX', ['GPIO1', 'UART0 TX'], 'USB serial. Leave it free while uploading.'),
        pin('GND', ['Ground']),
        pin('3V3', ['3.3 V power']),
      ],
    },
  ],
  datasheetUrl: 'https://cdn.hackaday.io/files/8856378895104/NODEMCU-DEVKIT-V1.0-INSTRUCTION-EN.pdf',
  source: 'built-in',
  sourceFile: '',
}

/**
 * ST NUCLEO-F401RE, Arduino Uno-style connectors only (CN6 power + CN8 analog on the left, CN5 + CN9
 * digital on the right), ST-LINK USB at the top. STM32 pins from the stm32duino NUCLEO_F401RE variant.
 * The two long ST morpho headers aren't drawn.
 */
export const NUCLEO_F401RE: BoardProfile = {
  id: 'nucleo-f401re',
  name: 'ST NUCLEO-F401RE',
  chip: 'STM32F401RE',
  logicVoltage: '3.3 V. Treat every pin as 3.3 V (the analog pins are not 5 V tolerant).',
  usbSide: 'top',
  warnings: [
    'It’s a 3.3 V board: don’t connect 5 V signals, especially to A0–A5.',
    'D0 and D1 are the ST-LINK USB serial (USART2). Anything wired to them can break Serial Monitor.',
    'D13 also drives the green LED LD2.',
    'Only the Arduino-style headers are shown; the long ST morpho headers have more pins.',
  ],
  keyFacts: [
    'The blue USER button B1 is PC13; the black RESET button is B2.',
    'Upload by dragging the binary onto the NODE_F401RE drive, or from the STM32 IDE / Arduino.',
    'D14/D15 are I2C1 (also reachable on the morpho header); D11–D13 are SPI1.',
    'Power from the ST-LINK USB, or 7–12 V into VIN.',
  ],
  headers: [
    {
      name: 'CN6 Power (left)',
      side: 'left',
      pins: [
        pin('NC', ['Not connected']),
        pin('IOREF', ['3.3 V reference'], 'Tells shields the logic level. Not a power source.'),
        pin('RESET', ['Reset (NRST)'], 'Pull low to reset.'),
        pin('+3V3', ['3.3 V power']),
        pin('+5V', ['5 V power'], 'Never connect it to a pin.'),
        pin('GND', ['Ground']),
        pin('GND', ['Ground']),
        pin('VIN', ['Power in (7–12 V)']),
      ],
    },
    {
      name: 'CN8 Analog (left)',
      side: 'left',
      pins: [
        pin('A0', ['PA0', 'ADC1_IN0', 'Digital I/O']),
        pin('A1', ['PA1', 'ADC1_IN1', 'Digital I/O']),
        pin('A2', ['PA4', 'ADC1_IN4', 'Digital I/O']),
        pin('A3', ['PB0', 'ADC1_IN8', 'Digital I/O']),
        pin('A4', ['PC1', 'ADC1_IN11', 'Digital I/O']),
        pin('A5', ['PC0', 'ADC1_IN10', 'Digital I/O']),
      ],
    },
    {
      name: 'CN5 Digital (right)',
      side: 'right',
      pins: [
        pin('D15', ['PB8', 'I2C1 SCL']),
        pin('D14', ['PB9', 'I2C1 SDA']),
        pin('AVDD', ['Analog reference']),
        pin('GND', ['Ground']),
        pin('D13', ['PA5', 'SPI1 SCK', 'LED LD2'], 'Also drives the green LED LD2.'),
        pin('D12', ['PA6', 'SPI1 MISO']),
        pin('D11', ['PA7', 'SPI1 MOSI', 'PWM']),
        pin('D10', ['PB6', 'SPI CS', 'PWM']),
        pin('D9', ['PC7', 'PWM']),
        pin('D8', ['PA9', 'PWM']),
      ],
    },
    {
      name: 'CN9 Digital (right)',
      side: 'right',
      pins: [
        pin('D7', ['PA8', 'PWM']),
        pin('D6', ['PB10', 'PWM']),
        pin('D5', ['PB4', 'PWM']),
        pin('D4', ['PB5']),
        pin('D3', ['PB3', 'PWM']),
        pin('D2', ['PA10']),
        pin('D1', ['PA2', 'USART2 TX']),
        pin('D0', ['PA3', 'USART2 RX']),
      ],
    },
  ],
  datasheetUrl: 'https://www.st.com/en/evaluation-tools/nucleo-f401re.html',
  source: 'built-in',
  sourceFile: '',
}

/** In the order TAs see them in Course setup's dropdown. */
export const BUILT_IN_BOARDS: BoardProfile[] = [
  ESP32_DEVKITC,
  ESP32_S3_DEVKITC,
  ESP32_C3_DEVKITM,
  FEATHER_ESP32_V2,
  FEATHER_HUZZAH32,
  NODEMCU_ESP8266,
  RASPBERRY_PI_PICO,
  ARDUINO_UNO,
  NUCLEO_F401RE,
]
