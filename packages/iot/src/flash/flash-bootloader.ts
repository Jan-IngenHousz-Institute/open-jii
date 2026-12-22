import type { FlashPlan } from "./flash-plan.ts";

export interface BootloaderUnit {
  /** esptool's `CHIP_NAME`, such as `ESP32-C3`. */
  chip: string;
  /** The factory MAC from eFuse, lower case with colons. */
  mac: string;
}

export interface FlashProgress {
  image: string;
  written: number;
  total: number;
}

/**
 * One session with a unit's ROM bootloader, in the order a flash uses it: connect, read what the
 * unit holds, write, read it back, reset out, and hand the port back.
 */
export interface FlashBootloader {
  /** Reads the chip and its MAC, preparing nothing for a write. */
  identify(): Promise<BootloaderUnit>;
  connect(): Promise<BootloaderUnit>;
  /** The MD5 of the flash region, lower-case hex. */
  regionMd5(offset: number, size: number): Promise<string>;
  write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void): Promise<void>;
  /** Resets the unit out of the bootloader into its app. */
  leave(): Promise<void>;
  close(): Promise<void>;
}
