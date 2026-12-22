import type { ITransportAdapter } from "@repo/iot";
import { AMBIT_SERIAL_DEFAULTS, identifyDevice } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

export interface UnitReply {
  /** The firmware version the unit named, absent when it named none. */
  version?: string;
  printed: string;
}

export interface SerialAccess {
  /** Asks the unit on a port which firmware it runs and closes the port; undefined when it does not open. */
  read(port: SerialPort): Promise<UnitReply | undefined>;
  grantedPorts(): Promise<SerialPort[]>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;

/** Bench serial ports, read through the Ambit driver's hello. */
export class WebSerialAccess implements SerialAccess {
  async read(port: SerialPort): Promise<UnitReply | undefined> {
    const adapter = await WebSerialAdapter.connect(port, AMBIT_SERIAL_DEFAULTS).catch(
      () => undefined,
    );
    if (adapter === undefined) {
      return undefined;
    }

    try {
      return await this.identify(adapter);
    } catch {
      return { printed: "" };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }

  async grantedPorts(): Promise<SerialPort[]> {
    return (await navigator.serial?.getPorts()) ?? [];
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
}
