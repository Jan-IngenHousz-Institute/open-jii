import type { BenchFlashFamily } from "@/util/firmware-family";

import type { AmbyteIdentity, ITransportAdapter } from "@repo/iot";
import {
  AMBIT_SERIAL_DEFAULTS,
  AMBYTE_SERIAL_DEFAULTS,
  AmbyteDriver,
  MINIPAR_SERIAL_DEFAULTS,
  identifyDevice,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

export interface UnitReply {
  /** The whole firmware version the unit printed, absent when it named none. */
  version?: string;
  printed: string;
  /** An Ambyte's `identity`, which is how it names its firmware. */
  identity?: AmbyteIdentity;
}

export interface SerialAccess {
  /** Asks the unit on a port which firmware it runs and closes the port; undefined when it does not open. */
  read(port: SerialPort): Promise<UnitReply | undefined>;
  grantedPorts(): Promise<SerialPort[]>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;

const SERIAL_DEFAULTS = {
  minipar: MINIPAR_SERIAL_DEFAULTS,
  ambit: AMBIT_SERIAL_DEFAULTS,
  ambyte: AMBYTE_SERIAL_DEFAULTS,
} satisfies Record<BenchFlashFamily, unknown>;

/** Bench serial ports, read through a MiniPAR's or an Ambit's hello or the Ambyte's `identity`. */
export class WebSerialAccess implements SerialAccess {
  constructor(private readonly family: BenchFlashFamily) {}

  async read(port: SerialPort): Promise<UnitReply | undefined> {
    const adapter = await WebSerialAdapter.connect(port, SERIAL_DEFAULTS[this.family]).catch(
      () => undefined,
    );
    if (adapter === undefined) {
      return undefined;
    }

    try {
      return this.family === "ambyte"
        ? await this.identifyAmbyte(adapter)
        : await this.identify(adapter);
    } catch {
      return { printed: "" };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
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

  private async identify(adapter: ITransportAdapter): Promise<UnitReply> {
    let printed = "";
    adapter.onDataReceived((chunk) => {
      printed += chunk;
    });
    await this.pause(LISTEN_MS);

    const { family, info } = await identifyDevice(adapter);
    const hello = typeof info.raw.helloReply === "string" ? info.raw.helloReply : "";
    const reply = [printed.trim(), hello].filter((part) => part !== "").join("\n");

    const isOfFamily = family === this.family;
    const version = isOfFamily ? (info.firmwareBuild ?? info.firmwareVersion) : undefined;

    return { version, printed: reply };
  }

  /** The driver waits out the console's start after a reset before it asks. */
  private async identifyAmbyte(adapter: ITransportAdapter): Promise<UnitReply> {
    let printed = "";
    adapter.onDataReceived((chunk) => {
      printed += chunk;
    });
    await this.pause(LISTEN_MS);

    const driver = new AmbyteDriver();
    await driver.initialize(adapter);
    const identity = await driver.identity();

    return { version: identity.firmware ?? undefined, printed: printed.trim(), identity };
  }
}
