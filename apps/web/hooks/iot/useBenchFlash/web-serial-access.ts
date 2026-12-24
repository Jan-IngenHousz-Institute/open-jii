import type { BenchFlashFamily } from "@/util/firmware-family";

import type { AmbyteIdentity, AmbyteStorage } from "@repo/iot";
import {
  AMBIT_SERIAL_DEFAULTS,
  AMBYTE_FRAMING,
  AMBYTE_SERIAL_DEFAULTS,
  AmbyteDriver,
  AmbyteRefusal,
  MINIPAR_SERIAL_DEFAULTS,
  identifyDevice,
  readSerialOverInfo,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

import { OverheardTransport } from "./overheard-transport";

/**
 * What is known of the measurements an Ambyte keeps. Only firmware that answered can declare its
 * formats, or declare none (null). A unit that stayed silent is `unknown`, never one of the others.
 */
export type UnitStorage =
  | { kind: "declared"; formats: AmbyteStorage | null }
  | { kind: "blank" }
  | { kind: "unknown" };

export interface UnitReply {
  /** The whole firmware version the unit printed, absent when it named none. */
  version?: string;
  /** The MAC the unit names itself by, absent when it names none. */
  serial?: string;
  printed: string;
  /** An Ambyte's `identity`, which is how it names its firmware. */
  identity?: AmbyteIdentity;
  /** An Ambyte's only. The other families declare nothing about what they keep. */
  storage?: UnitStorage;
  /** The port was open for `SILENT_MS` and not a byte came: the unit never left its downloader. */
  isSilent?: boolean;
}

export interface SerialAccess {
  /**
   * Asks the unit on a port which firmware it runs and closes the port; undefined when the port does
   * not open, or goes while the unit is asked. `onLost` then takes what the unit had printed.
   */
  read(port: SerialPort, onLost?: (printed: string) => void): Promise<UnitReply | undefined>;
  grantedPorts(): Promise<SerialPort[]>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;
/** An Ambyte that starts prints its log within seconds; one still in its downloader prints nothing. */
const SILENT_MS = 10_000;

/**
 * What the ESP32-S3's boot ROM prints for the header at 0x0 of an erased flash. A flash it could
 * not read gives the same line, so a flash still compares the partition table before it writes.
 */
const ERASED_FLASH = /invalid header: 0xffffffff/i;

const SERIAL_DEFAULTS = {
  minipar: MINIPAR_SERIAL_DEFAULTS,
  ambit: AMBIT_SERIAL_DEFAULTS,
  ambyte: AMBYTE_SERIAL_DEFAULTS,
} satisfies Record<BenchFlashFamily, unknown>;

/** Bench serial ports, read through a MiniPAR's or an Ambit's hello or the Ambyte's `identity`. */
export class WebSerialAccess implements SerialAccess {
  constructor(private readonly family: BenchFlashFamily) {}

  async read(port: SerialPort, onLost?: (printed: string) => void): Promise<UnitReply | undefined> {
    const adapter = await WebSerialAdapter.connect(port, SERIAL_DEFAULTS[this.family]).catch(
      () => undefined,
    );
    if (adapter === undefined) {
      return undefined;
    }

    const unit = new OverheardTransport(adapter);
    try {
      return this.family === "ambyte" ? await this.identifyAmbyte(unit) : await this.identify(unit);
    } catch (error) {
      const { printed } = unit;
      if (!unit.isConnected()) {
        onLost?.(printed);
        return undefined;
      }

      return { printed, storage: WebSerialAccess.storageWithoutIdentity(error, printed) };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }

  /** Firmware from before `identity` says it does not know the command, and so declares nothing. */
  private static storageWithoutIdentity(error: unknown, printed: string): UnitStorage {
    const isOlderFirmware = error instanceof AmbyteRefusal && error.reason === "unsupported";
    if (isOlderFirmware) {
      return { kind: "declared", formats: null };
    }

    return ERASED_FLASH.test(printed) ? { kind: "blank" } : { kind: "unknown" };
  }

  /** The ports this page may open without the chooser, whatever unit is on them. */
  static async grantedPorts(): Promise<SerialPort[]> {
    return (await navigator.serial?.getPorts()) ?? [];
  }

  grantedPorts(): Promise<SerialPort[]> {
    return WebSerialAccess.grantedPorts();
  }

  pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  now(): number {
    return Date.now();
  }

  private async identify(unit: OverheardTransport): Promise<UnitReply> {
    await this.pause(LISTEN_MS);
    const { printed } = unit;

    const { family, info, connector } = await identifyDevice(unit);
    const hello = typeof info.raw.helloReply === "string" ? info.raw.helloReply : "";
    const reply = [printed, hello].filter((part) => part !== "").join("\n");

    if (family !== this.family) {
      return { printed: reply };
    }

    const serial =
      info.deviceId ?? (await readSerialOverInfo(connector, family).catch(() => undefined));
    return { version: info.firmwareBuild ?? info.firmwareVersion, serial, printed: reply };
  }

  /** A unit that prints is given its console's whole start; a silent one is not waited out. */
  private async identifyAmbyte(unit: OverheardTransport): Promise<UnitReply> {
    await this.pause(LISTEN_MS);
    const { printed } = unit;

    const driver = new AmbyteDriver({ consoleReadyTimeoutMs: SILENT_MS - LISTEN_MS });
    await driver.initialize(unit);
    if (!unit.isConnected()) {
      throw new Error("The port went while the unit started");
    }
    if (!unit.hasPrinted) {
      return { printed: "", storage: { kind: "unknown" }, isSilent: true };
    }

    await driver.waitForConsole(AMBYTE_FRAMING.CONSOLE_READY_TIMEOUT);
    const identity = await driver.identity();

    return {
      version: identity.firmware ?? undefined,
      serial: identity.mac ?? undefined,
      printed,
      identity,
      storage: { kind: "declared", formats: identity.storage },
    };
  }
}
