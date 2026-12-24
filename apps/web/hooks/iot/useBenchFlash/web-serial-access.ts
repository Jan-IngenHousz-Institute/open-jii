import type { BenchFlashFamily } from "@/util/firmware-family";

import type { AmbyteIdentity, AmbyteStorage, SensorFamily } from "@repo/iot";
import {
  AMBIT_SERIAL_DEFAULTS,
  AMBYTE_SERIAL_DEFAULTS,
  AmbyteDriver,
  AmbyteRefusal,
  GENERIC_SERIAL_DEFAULTS,
  MINIPAR_SERIAL_DEFAULTS,
  identifyDevice,
  readSerialOverInfo,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { SerialPortInUseError, WebSerialAdapter } from "@repo/iot/transport/web";

import { OverheardTransport } from "./overheard-transport";

/**
 * What is known of the measurements an Ambyte keeps. Only firmware that answered can declare its
 * formats, or declare none (null). A unit that stayed silent is `unknown`, never one of the others.
 */
export type UnitStorage =
  | { kind: "declared"; formats: AmbyteStorage | null }
  | { kind: "blank" }
  | { kind: "unknown" };

/** A family a unit can name. One that names none answers as `generic`. */
export type NamedFamily = Exclude<SensorFamily, "generic">;

/** Why a port gave no unit to ask. */
export type PortFailure = "portInUse" | "openFailed";

/** What a unit said of its family, absent when it named none, or why its port did not open. */
export type FamilyAnswer =
  | { kind: "asked"; family?: NamedFamily }
  | { kind: "notOpened"; reason: PortFailure };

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
  /** The family the unit named, when it is another than the one it was asked as. */
  otherFamily?: NamedFamily;
  /** The port was open for `SILENT_MS` and not a byte came: the unit never left its downloader. */
  isSilent?: boolean;
}

export interface ReadOptions {
  onNotOpened?: (failure: PortFailure) => void;
  /** Takes what the unit had printed when its port went while it was asked. */
  onLost?: (printed: string) => void;
  /** Lets go of the port at once when nobody wants the answer any more. */
  signal?: AbortSignal;
}

export interface SerialAccess {
  /**
   * Asks the unit on a port which firmware it runs and closes the port; undefined when the port does
   * not open, or goes while the unit is asked.
   */
  read(port: SerialPort, options?: ReadOptions): Promise<UnitReply | undefined>;
  grantedPorts(): Promise<SerialPort[]>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;
/** An Ambyte that starts prints its log within seconds; one still in its downloader prints nothing. */
const SILENT_MS = 10_000;
const PROBE_MS = 1000;
/** One more look for an Ambyte's prompt, then two hellos and an INFO. */
const OTHER_FAMILY_MS = 4 * PROBE_MS;

/** An Ambyte's log while it starts, whose lines cut short can read as another family's hello. */
const AMBYTE_LOG = /^[EWIDV] \(\d+\) /m;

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

  /**
   * Asks the unit on a port only which family it is, which takes about five seconds for one that
   * says nothing.
   */
  static async askFamily(port: SerialPort): Promise<FamilyAnswer> {
    const adapter = await WebSerialAdapter.connect(port, GENERIC_SERIAL_DEFAULTS).catch(
      (error: unknown) => WebSerialAccess.portFailure(error),
    );
    if (typeof adapter === "string") {
      return { kind: "notOpened", reason: adapter };
    }

    const unit = new OverheardTransport(adapter);
    try {
      await WebSerialAccess.wait(LISTEN_MS);
      return { kind: "asked", family: await WebSerialAccess.familyOf(unit) };
    } catch {
      return { kind: "asked" };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }

  async read(
    port: SerialPort,
    { onNotOpened, onLost, signal }: ReadOptions = {},
  ): Promise<UnitReply | undefined> {
    if (signal?.aborted) {
      return undefined;
    }

    const adapter = await WebSerialAdapter.connect(port, SERIAL_DEFAULTS[this.family]).catch(
      (error: unknown) => {
        onNotOpened?.(WebSerialAccess.portFailure(error));
        return undefined;
      },
    );
    if (adapter === undefined) {
      return undefined;
    }

    const unit = new OverheardTransport(adapter);
    const letGo = () => void adapter.disconnect().catch(() => undefined);
    signal?.addEventListener("abort", letGo, { once: true });
    try {
      if (signal?.aborted) {
        return undefined;
      }
      return this.family === "ambyte" ? await this.identifyAmbyte(unit) : await this.identify(unit);
    } catch (error) {
      const { printed } = unit;
      if (!unit.isConnected()) {
        onLost?.(printed);
        return undefined;
      }

      return { printed, storage: WebSerialAccess.storageWithoutIdentity(error, printed) };
    } finally {
      signal?.removeEventListener("abort", letGo);
      await adapter.disconnect().catch(() => undefined);
    }
  }

  private static portFailure(error: unknown): PortFailure {
    return error instanceof SerialPortInUseError ? "portInUse" : "openFailed";
  }

  private static wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private static async familyOf(unit: OverheardTransport): Promise<NamedFamily | undefined> {
    if (AMBYTE_LOG.test(unit.printed)) {
      return undefined;
    }

    const { family } = await identifyDevice(unit, {
      probeTimeoutMs: PROBE_MS,
      recogniseAmbyte: true,
    });
    return family === "generic" ? undefined : family;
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
    return WebSerialAccess.wait(ms);
  }

  now(): number {
    return Date.now();
  }

  private async identify(unit: OverheardTransport): Promise<UnitReply> {
    await this.pause(LISTEN_MS);
    const { printed } = unit;

    const { family, info, connector } = await identifyDevice(unit, { recogniseAmbyte: true });
    const hello = typeof info.raw.helloReply === "string" ? info.raw.helloReply : "";
    const reply = [printed, hello].filter((part) => part !== "").join("\n");

    if (family === "generic") {
      return { printed: reply };
    }
    if (family !== this.family) {
      return { printed: reply, otherFamily: family };
    }

    const serial =
      info.deviceId ?? (await readSerialOverInfo(connector, family).catch(() => undefined));
    return { version: info.firmwareBuild ?? info.firmwareVersion, serial, printed: reply };
  }

  /** A unit that prints is given its console's whole start; a silent one is not waited out. */
  private async identifyAmbyte(unit: OverheardTransport): Promise<UnitReply> {
    await this.pause(LISTEN_MS);
    const { printed } = unit;

    const starting = new AmbyteDriver({
      consoleReadyTimeoutMs: SILENT_MS - LISTEN_MS - OTHER_FAMILY_MS,
    });
    await starting.initialize(unit);
    const hasConsole = await starting.waitForConsole(PROBE_MS).then(
      () => true,
      () => false,
    );
    if (!unit.isConnected()) {
      throw new Error("The port went while the unit started");
    }

    const named = hasConsole ? this.family : await WebSerialAccess.familyOf(unit);
    if (named !== undefined && named !== this.family) {
      return { printed: unit.printed, storage: { kind: "unknown" }, otherFamily: named };
    }
    if (!unit.hasPrinted) {
      return { printed: "", storage: { kind: "unknown" }, isSilent: true };
    }

    // The question about the family took the line over, so another driver asks the console.
    const driver = new AmbyteDriver();
    await driver.initialize(unit);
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
