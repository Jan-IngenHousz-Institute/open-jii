/**
 * Writes a checked plan to an ESP32 over Web Serial with esptool-js. It owns the port for the
 * session and closes it afterwards, so the caller can open it again for identification.
 */
import { CustomReset, ESPLoader, Transport } from "esptool-js";
import type { Before, IEspLoaderTerminal } from "esptool-js";

import type { SerialPort } from "../../transport/web/serial.ts";
import { ROM_BAUD_RATE } from "../flash-families.ts";
import type { BootloaderEntry, BootloaderExit, FlashChip } from "../flash-families.ts";
import type { FlashPlan } from "../flash-plan.ts";
import { Md5 } from "../md5.ts";

const ESPRESSIF_VID = 0x303a;
const USB_JTAG_SERIAL_PID = 0x1001;

/** Python esptool's RTS hard reset; esptool-js 0.7.1's own one only releases RTS. */
const RTS_PULSE = "R1|W100|R0";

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

const ENTRY_MODE: Record<BootloaderEntry, Before> = {
  "usb-jtag-serial": "usb_reset",
  classic: "default_reset",
  "boot-button": "no_reset",
};

export interface FlashProgress {
  image: string;
  written: number;
  total: number;
}

export interface RegionCheck {
  name: string;
  offset: number;
  expected: string;
  reported: string;
  matches: boolean;
}

export interface FlashOutcome {
  chip: string;
  /** Upper case, as an Ambyte's `identity` reply writes it. */
  mac: string;
  usedStub: boolean;
  baudRate: number;
  bytes: number;
  connectMs: number;
  writeMs: number;
  verifyMs: number;
  regions: RegionCheck[];
  exit: BootloaderExit;
}

export interface FlashSessionOptions {
  entry?: BootloaderEntry;
  exit?: BootloaderExit;
  onProgress?: (progress: FlashProgress) => void;
  onLog?: (line: string) => void;
}

export class FlashSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlashSessionError";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A ROM loader reports MD5 as 32 ASCII hex characters, which esptool-js hex-encodes again. */
const romMd5 = (reported: string) =>
  (reported.match(/../g) ?? []).map((pair) => String.fromCharCode(parseInt(pair, 16))).join("");

const padToWord = (data: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4).fill(0xff);
  padded.set(data);
  return padded;
};

export class EsptoolFlasher {
  constructor(private readonly port: SerialPort) {}

  get isUsbJtagSerial(): boolean {
    const info = this.port.getInfo();
    return info.usbVendorId === ESPRESSIF_VID && info.usbProductId === USB_JTAG_SERIAL_PID;
  }

  async flash(plan: FlashPlan, options: FlashSessionOptions = {}): Promise<FlashOutcome> {
    const { spec } = plan;
    const entry = options.entry ?? spec.entry;
    const exit = options.exit ?? spec.exit;

    const isRunUserCodeWithStub = exit === "run-user-code" && spec.useStub;
    if (isRunUserCodeWithStub) {
      throw new FlashSessionError("run-user-code works only without the stub");
    }

    const transport = new Transport(this.port, false);
    const loader = new ESPLoader({
      transport,
      baudrate: spec.useStub ? spec.baudRate : ROM_BAUD_RATE,
      romBaudrate: ROM_BAUD_RATE,
      terminal: this.terminal(options.onLog),
    });

    try {
      const connectStarted = performance.now();
      await loader.detectChip(ENTRY_MODE[entry]);

      if (loader.chip.CHIP_NAME !== spec.chip) {
        throw new FlashSessionError(
          `the unit is an ${loader.chip.CHIP_NAME}, and a ${spec.family} is an ${spec.chip}`,
        );
      }

      const mac = (await loader.chip.readMac(loader)).toUpperCase();

      if (this.isUsbJtagSerial) {
        await this.disableWatchdogs(loader, spec.chip);
      }

      if (spec.useStub) {
        await loader.runStub();
        if (spec.baudRate !== ROM_BAUD_RATE) {
          await loader.changeBaud();
        }
      } else {
        await loader.flashSpiAttach(0);
      }
      const connectMs = performance.now() - connectStarted;

      const writeStarted = performance.now();
      await loader.writeFlash({
        fileArray: plan.images.map((image) => ({ data: image.data, address: image.offset })),
        flashMode: "keep",
        flashFreq: "keep",
        flashSize: "keep",
        eraseAll: false,
        compress: true,
        reportProgress: (index, written, total) =>
          options.onProgress?.({ image: plan.images[index]?.name ?? "", written, total }),
      });
      const writeMs = performance.now() - writeStarted;

      const verifyStarted = performance.now();
      const regions = await this.verify(loader, plan);
      const verifyMs = performance.now() - verifyStarted;

      await this.leave(loader, transport, spec.chip, exit);

      return {
        chip: loader.chip.CHIP_NAME,
        mac,
        usedStub: loader.IS_STUB,
        baudRate: loader.transport.baudrate,
        bytes: plan.totalBytes,
        connectMs,
        writeMs,
        verifyMs,
        regions,
        exit,
      };
    } finally {
      await transport.disconnect().catch(() => undefined);
    }
  }

  private async verify(loader: ESPLoader, plan: FlashPlan): Promise<RegionCheck[]> {
    const checks: RegionCheck[] = [];

    for (const image of plan.images) {
      const padded = padToWord(image.data);
      const expected = Md5.hex(padded);
      const answer = await loader.flashMd5sum(image.offset, padded.length);
      const reported = loader.IS_STUB ? answer : romMd5(answer);
      checks.push({
        name: image.name,
        offset: image.offset,
        expected,
        reported,
        matches: reported === expected,
      });
    }

    return checks;
  }

  /** A USB Serial/JTAG reset leaves both watchdogs running, and they can fire mid-write. */
  private async disableWatchdogs(loader: ESPLoader, chip: FlashChip): Promise<void> {
    const registers = WATCHDOG_REGISTERS[chip];

    await loader.writeReg(registers.wdtProtect, WDT_KEY);
    await loader.writeReg(registers.wdtConfig0, 0);
    await loader.writeReg(registers.wdtProtect, 0);

    const swd = await loader.readReg(registers.swdConf);
    await loader.writeReg(registers.swdProtect, SWD_KEY);
    await loader.writeReg(registers.swdConf, (swd | SWD_AUTO_FEED) >>> 0);
    await loader.writeReg(registers.swdProtect, 0);
  }

  private async leave(
    loader: ESPLoader,
    transport: Transport,
    chip: FlashChip,
    exit: BootloaderExit,
  ): Promise<void> {
    if (exit === "rts-pulse") {
      await new CustomReset(transport, RTS_PULSE).reset();
      return;
    }

    if (exit === "run-user-code") {
      await loader.after("soft_reset");
      return;
    }

    const registers = WATCHDOG_REGISTERS[chip];
    await loader.writeReg(registers.wdtProtect, WDT_KEY);
    await loader.writeReg(registers.wdtConfig1, 2000);
    await loader.writeReg(registers.wdtConfig0, WDT_SYSTEM_RESET);
    // The reset can land before the lock's reply does.
    await loader.writeReg(registers.wdtProtect, 0).catch(() => undefined);
    await sleep(500);
  }

  private terminal(onLog?: (line: string) => void): IEspLoaderTerminal {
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
