/**
 * How each ESP32 family is flashed at a bench, read from its firmware repository and the
 * desktop tool that flashes it today.
 */

export const FLASH_FAMILIES = ["minipar", "ambit", "ambyte"] as const;

export type FlashFamily = (typeof FLASH_FAMILIES)[number];

/** esptool-js's `CHIP_NAME` for the chip, which a connect must report. */
export type FlashChip = "ESP32-C3" | "ESP32-S3";

/**
 * `usb-jtag-serial` and `classic` drive DTR and RTS through `SerialPort.setSignals`; `classic`
 * is for a USB to serial bridge, and becomes the other on a port that is the chip's own USB.
 * `boot-button` sends nothing and a person holds the unit's boot button while it connects.
 */
export type BootloaderEntry = "usb-jtag-serial" | "classic" | "boot-button";

/**
 * `run-user-code` jumps from the ROM loader into the app without a chip reset, so it works only
 * without the stub. `watchdog` arms the RTC watchdog through register writes. `rts-pulse` asserts
 * and releases RTS, which on Windows can wake an ESP32-S3 back in the ROM downloader.
 */
export type BootloaderExit = "run-user-code" | "watchdog" | "rts-pulse";

/** A flash range, end exclusive. */
export interface FlashRange {
  name: string;
  start: number;
  end: number;
}

/** A region a release writes, at the offset its manifest must name. */
export interface FlashRegionSpec {
  name: string;
  offset: number;
}

export interface FlashFamilySpec {
  family: FlashFamily;
  chip: FlashChip;
  /** The baud rate after connecting; the ROM always answers at 115200 first. */
  baudRate: number;
  useStub: boolean;
  entry: BootloaderEntry;
  exit: BootloaderExit;
  regions: readonly FlashRegionSpec[];
  /** Extra regions a session may also write, such as a per-unit settings image. */
  optionalRegions: readonly FlashRegionSpec[];
  /** Ranges a flash must never touch, after rounding each image up to whole sectors. */
  protectedRanges: readonly FlashRange[];
}

export const ROM_BAUD_RATE = 115200;

/** The ROM erases whole 4 KiB sectors before writing, so an image owns every sector it reaches. */
export const FLASH_SECTOR_BYTES = 0x1000;

/** Arduino ESP32's 4 MB `default.csv`, which both C3 families build with. */
const ARDUINO_DEFAULT_NVS: FlashRange = { name: "nvs", start: 0x9000, end: 0xe000 };

export const FLASH_FAMILY_SPECS: Record<FlashFamily, FlashFamilySpec> = {
  minipar: {
    family: "minipar",
    chip: "ESP32-C3",
    // Native USB Serial/JTAG ignores the line rate and the stub fails over it.
    baudRate: ROM_BAUD_RATE,
    useStub: false,
    entry: "usb-jtag-serial",
    exit: "rts-pulse",
    regions: [
      { name: "bootloader", offset: 0x0 },
      { name: "partition-table", offset: 0x8000 },
      { name: "otadata", offset: 0xe000 },
      { name: "app", offset: 0x10000 },
    ],
    optionalRegions: [],
    protectedRanges: [ARDUINO_DEFAULT_NVS],
  },
  ambit: {
    family: "ambit",
    chip: "ESP32-C3",
    baudRate: ROM_BAUD_RATE,
    useStub: false,
    // The bench reaches it through a CH9102 bridge, the port its console speaks on.
    entry: "classic",
    exit: "rts-pulse",
    regions: [
      { name: "bootloader", offset: 0x0 },
      { name: "partition-table", offset: 0x8000 },
      { name: "otadata", offset: 0xe000 },
      { name: "app", offset: 0x10000 },
    ],
    optionalRegions: [],
    protectedRanges: [ARDUINO_DEFAULT_NVS],
  },
  ambyte: {
    family: "ambyte",
    chip: "ESP32-S3",
    baudRate: 460800,
    useStub: true,
    entry: "usb-jtag-serial",
    exit: "watchdog",
    regions: [
      { name: "bootloader", offset: 0x0 },
      { name: "partition-table", offset: 0x8000 },
      { name: "otadata", offset: 0xf000 },
      { name: "app", offset: 0x20000 },
    ],
    optionalRegions: [
      { name: "settings", offset: 0x9000 },
      { name: "schedule", offset: 0x620000 },
    ],
    // Field measurements live in `storage`; a re-flash keeps them.
    protectedRanges: [{ name: "storage", start: 0x6a0000, end: 0x1000000 }],
  },
};

export function isFlashFamily(value: unknown): value is FlashFamily {
  return FLASH_FAMILIES.some((family) => family === value);
}
