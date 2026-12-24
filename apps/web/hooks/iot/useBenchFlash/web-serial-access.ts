import type { BenchFlashFamily } from "@/util/firmware-family";

import type { AmbyteIdentity, ITransportAdapter } from "@repo/iot";
import {
  AMBIT_SERIAL_DEFAULTS,
  AMBYTE_FRAMING,
  AMBYTE_SERIAL_DEFAULTS,
  AmbyteDriver,
  identifyDevice,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

export interface UnitReply {
  /** The firmware version the unit named, absent when it named none. */
  version?: string;
  printed: string;
  /** An Ambyte's `identity`, which is how it names its firmware. */
  identity?: AmbyteIdentity;
  /** The port was open for `SILENT_MS` and not a byte came: the unit never left its downloader. */
  isSilent?: boolean;
}

export interface SerialAccess {
  /** Asks the unit on a port which firmware it runs and closes the port; undefined when it does not open. */
  read(port: SerialPort): Promise<UnitReply | undefined>;
  grantedPorts(): Promise<SerialPort[]>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;
/** An Ambyte that starts prints its log within seconds; one still in its downloader prints nothing. */
const SILENT_MS = 10_000;

const SERIAL_DEFAULTS = {
  ambit: AMBIT_SERIAL_DEFAULTS,
  ambyte: AMBYTE_SERIAL_DEFAULTS,
} satisfies Record<BenchFlashFamily, unknown>;

/** Bench serial ports, read through the Ambit driver's hello or the Ambyte's `identity`. */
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

    return { version: family === "ambit" ? info.firmwareVersion : undefined, printed: reply };
  }

  /** A unit that prints is given its console's whole start; a silent one is not waited out. */
  private async identifyAmbyte(adapter: WebSerialAdapter): Promise<UnitReply | undefined> {
    let printed = "";
    let bytesPrinted = 0;
    adapter.onBytesReceived((bytes) => {
      bytesPrinted += bytes.length;
    });
    adapter.onDataReceived((chunk) => {
      printed += chunk;
    });
    await this.pause(LISTEN_MS);

    const driver = new AmbyteDriver({ consoleReadyTimeoutMs: SILENT_MS - LISTEN_MS });
    await driver.initialize(adapter);
    if (!adapter.isConnected()) {
      return undefined;
    }
    if (bytesPrinted === 0) {
      return { printed: "", isSilent: true };
    }

    await driver.waitForConsole(AMBYTE_FRAMING.CONSOLE_READY_TIMEOUT);
    const identity = await driver.identity();

    return { version: identity.firmware ?? undefined, printed: printed.trim(), identity };
  }
}
