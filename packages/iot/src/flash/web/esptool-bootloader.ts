/**
 * A unit's ROM bootloader over Web Serial, through esptool-js 0.7.1. Kept behind its own entry
 * point so esptool-js never reaches the mobile bundle.
 */
import { CustomReset, ESPLoader, Transport } from "esptool-js";
import type { Before, IEspLoaderTerminal } from "esptool-js";

import type { SerialPort } from "../../transport/web/serial.ts";
import type { BootloaderUnit, FlashBootloader, FlashProgress } from "../flash-bootloader.ts";
import { ROM_BAUD_RATE } from "../flash-families.ts";
import type { BootloaderEntry, FlashChip, FlashFamilySpec } from "../flash-families.ts";
import type { FlashPlan } from "../flash-plan.ts";

const ESPRESSIF_VID = 0x303a;
const USB_JTAG_SERIAL_PID = 0x1001;

/**
 * Python esptool's RTS hard reset; esptool-js 0.7.1's own one only releases RTS. DTR is released
 * first because every RTS change sends DTR again as esptool-js last held it, which is asserted
 * after a classic entry, and a bridge that sees both asserted does not reset the chip.
 */
const RTS_PULSE = "D0|R1|W100|R0";

/** RTC watchdog and super watchdog registers, from Python esptool's `targets/esp32c3.py` and `esp32s3.py`. */
const WATCHDOG_REGISTERS: Record<
  FlashChip,
  {
    wdtProtect: number;
    wdtConfig0: number;
    wdtConfig1: number;
    swdConf: number;
    swdProtect: number;
  }
> = {
  "ESP32-C3": {
    wdtProtect: 0x600080a8,
    wdtConfig0: 0x60008090,
    wdtConfig1: 0x60008094,
    swdConf: 0x600080ac,
    swdProtect: 0x600080b0,
  },
  "ESP32-S3": {
    wdtProtect: 0x600080b0,
    wdtConfig0: 0x60008098,
    wdtConfig1: 0x6000809c,
    swdConf: 0x600080b4,
    swdProtect: 0x600080b8,
  },
};
const WDT_KEY = 0x50d83aa1;
const SWD_KEY = 0x8f1d312a;
const SWD_AUTO_FEED = 0x80000000;
// Enable, system reset on stage 0 after 2000 slow clock ticks.
const WDT_SYSTEM_RESET = ((1 << 31) | (5 << 28) | (1 << 8) | 2) >>> 0;

const hasWatchdogRegisters = (chip: string): chip is FlashChip =>
  Object.keys(WATCHDOG_REGISTERS).includes(chip);

const ENTRY_MODE: Record<BootloaderEntry, Before> = {
  "usb-jtag-serial": "usb_reset",
  classic: "default_reset",
  "boot-button": "no_reset",
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A ROM loader reports MD5 as 32 ASCII hex characters, which esptool-js hex-encodes again. */
const romMd5 = (reported: string) =>
  (reported.match(/../g) ?? []).map((pair) => String.fromCharCode(parseInt(pair, 16))).join("");

export class EsptoolBootloader implements FlashBootloader {
  private readonly transport: Transport;
  private readonly loader: ESPLoader;
  private answered: string | undefined;

  constructor(
    private readonly port: SerialPort,
    private readonly spec: FlashFamilySpec,
    onLog?: (line: string) => void,
  ) {
    this.transport = new Transport(port, false);
    this.loader = new ESPLoader({
      transport: this.transport,
      baudrate: spec.useStub ? spec.baudRate : ROM_BAUD_RATE,
      romBaudrate: ROM_BAUD_RATE,
      terminal: EsptoolBootloader.terminal(onLog),
    });
  }

  get isUsbJtagSerial(): boolean {
    const info = this.port.getInfo();
    return info.usbVendorId === ESPRESSIF_VID && info.usbProductId === USB_JTAG_SERIAL_PID;
  }

  async identify(): Promise<BootloaderUnit> {
    await this.loader.detectChip(ENTRY_MODE[this.spec.entry]);

    const chip = this.loader.chip.CHIP_NAME;
    this.answered = chip;
    const mac = await this.loader.chip.readMac(this.loader);

    return { chip, mac };
  }

  /** Prepares the session to write only when the chip is the family's, so a wrong unit is left as it was. */
  async connect(): Promise<BootloaderUnit> {
    const unit = await this.identify();

    if (unit.chip === this.spec.chip) {
      await this.prepare(this.spec.chip);
    }

    return unit;
  }

  async regionMd5(offset: number, size: number): Promise<string> {
    const answer = await this.loader.flashMd5sum(offset, size);

    return this.loader.IS_STUB ? answer : romMd5(answer);
  }

  async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void): Promise<void> {
    await this.loader.writeFlash({
      fileArray: plan.images.map((image) => ({ data: image.data, address: image.offset })),
      flashMode: "keep",
      flashFreq: "keep",
      flashSize: "keep",
      eraseAll: false,
      compress: true,
      reportProgress: (index, written, total) =>
        onProgress({ image: plan.images[index]?.name ?? "", written, total }),
    });
  }

  /**
   * A chip of another family leaves by its own watchdog where it has one, since an RTS pulse can
   * keep an ESP32-S3 in its downloader.
   */
  async leave(): Promise<void> {
    const answered = this.answered;
    const isOtherKnownChip =
      answered !== undefined && answered !== this.spec.chip && hasWatchdogRegisters(answered);

    if (isOtherKnownChip) {
      await this.resetByWatchdog(answered);
      return;
    }

    if (this.spec.exit === "rts-pulse") {
      await new CustomReset(this.transport, RTS_PULSE).reset();
      return;
    }

    if (this.spec.exit === "run-user-code") {
      await this.loader.after("soft_reset");
      return;
    }

    await this.resetByWatchdog(this.spec.chip);
  }

  async close(): Promise<void> {
    await this.transport.disconnect().catch(() => undefined);
  }

  private async resetByWatchdog(chip: FlashChip): Promise<void> {
    const registers = WATCHDOG_REGISTERS[chip];
    await this.loader.writeReg(registers.wdtProtect, WDT_KEY);
    await this.loader.writeReg(registers.wdtConfig1, 2000);
    await this.loader.writeReg(registers.wdtConfig0, WDT_SYSTEM_RESET);
    // The reset can land before the lock's reply does.
    await this.loader.writeReg(registers.wdtProtect, 0).catch(() => undefined);
    await sleep(500);
  }

  private async prepare(chip: FlashChip): Promise<void> {
    if (this.isUsbJtagSerial) {
      await this.disableWatchdogs(chip);
    }

    if (!this.spec.useStub) {
      await this.loader.flashSpiAttach(0);
      return;
    }

    await this.loader.runStub();
    if (this.spec.baudRate !== ROM_BAUD_RATE) {
      await this.loader.changeBaud();
    }
  }

  /** A USB Serial/JTAG reset leaves both watchdogs running, and they can fire mid-write. */
  private async disableWatchdogs(chip: FlashChip): Promise<void> {
    const registers = WATCHDOG_REGISTERS[chip];

    await this.loader.writeReg(registers.wdtProtect, WDT_KEY);
    await this.loader.writeReg(registers.wdtConfig0, 0);
    await this.loader.writeReg(registers.wdtProtect, 0);

    const swd = await this.loader.readReg(registers.swdConf);
    await this.loader.writeReg(registers.swdProtect, SWD_KEY);
    await this.loader.writeReg(registers.swdConf, (swd | SWD_AUTO_FEED) >>> 0);
    await this.loader.writeReg(registers.swdProtect, 0);
  }

  private static terminal(onLog?: (line: string) => void): IEspLoaderTerminal {
    let pending = "";

    return {
      clean: () => {
        pending = "";
      },
      write: (data) => {
        pending += data;
      },
      writeLine: (data) => {
        onLog?.(pending + data);
        pending = "";
      },
    };
  }
}
