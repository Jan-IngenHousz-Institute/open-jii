import type { ITransportAdapter } from "@repo/iot";
import { AMBIT_SERIAL_DEFAULTS, identifyDevice } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

import type { RestartReport, UnitRestart } from "./bench-flash";

/** How the port came back after the flash reset the unit. */
export type PortReturnRoute = "same-port" | "granted-port" | "choose-again";

export interface UnitReply {
  version?: string;
  printed: string;
}

export interface SerialAccess {
  connect(port: SerialPort): Promise<ITransportAdapter>;
  grantedPorts(): Promise<SerialPort[]>;
  /** The version the unit on an open port reports, through its family's driver. */
  identify(adapter: ITransportAdapter): Promise<UnitReply>;
  pause(ms: number): Promise<void>;
  now(): number;
}

const LISTEN_MS = 1500;
const RETRY_MS = 2000;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function identifyAmbit(adapter: ITransportAdapter): Promise<UnitReply> {
  let printed = "";
  adapter.onDataReceived((chunk) => {
    printed += chunk;
  });
  await pause(LISTEN_MS);

  const { family, info } = await identifyDevice(adapter);
  const hello = typeof info.raw.helloReply === "string" ? info.raw.helloReply : "";
  const reply = [printed.trim(), hello].filter((part) => part !== "").join("\n");

  return { version: family === "ambit" ? info.firmwareVersion : undefined, printed: reply };
}

export const webSerialAccess: SerialAccess = {
  connect: (port) => WebSerialAdapter.connect(port, AMBIT_SERIAL_DEFAULTS),
  grantedPorts: async () => (await navigator.serial?.getPorts()) ?? [],
  identify: identifyAmbit,
  pause,
  now: () => Date.now(),
};

/**
 * Gets the flashed unit's port back and asks the unit which firmware it runs, until it answers
 * with a version or the deadline passes. A USB Serial/JTAG unit drops off the bus on reset, so
 * the port comes back as the same object, as another granted port with the same ids, or only
 * once a person chooses it again.
 */
export class SerialUnitRestart implements UnitRestart {
  private offered: SerialPort | undefined;

  constructor(
    private readonly port: SerialPort,
    private readonly onRoute: (route: PortReturnRoute) => void,
    private readonly access: SerialAccess = webSerialAccess,
  ) {}

  /** The port a person chose again after neither route found it. */
  offer(port: SerialPort): void {
    this.offered = port;
  }

  async awaitReport(deadline: number): Promise<RestartReport> {
    let printed = "";

    while (this.access.now() < deadline) {
      const reopened = await this.reopen();

      if (reopened === undefined) {
        this.onRoute("choose-again");
      } else {
        this.onRoute(reopened.route);
        const reply = await this.ask(reopened.adapter);
        printed = reply.printed || printed;

        if (reply.version !== undefined) {
          return reply;
        }
      }

      await this.access.pause(RETRY_MS);
    }

    return { printed };
  }

  private async ask(adapter: ITransportAdapter): Promise<UnitReply> {
    try {
      return await this.access.identify(adapter);
    } catch {
      return { printed: "" };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }

  private async reopen(): Promise<
    { adapter: ITransportAdapter; route: PortReturnRoute } | undefined
  > {
    const offered = this.offered;
    if (offered !== undefined) {
      const adapter = await this.access.connect(offered).catch(() => undefined);
      return adapter === undefined ? undefined : { adapter, route: "choose-again" };
    }

    const same = await this.access.connect(this.port).catch(() => undefined);
    if (same !== undefined) {
      return { adapter: same, route: "same-port" };
    }

    const granted = await this.grantedTwin();
    const adapter =
      granted === undefined ? undefined : await this.access.connect(granted).catch(() => undefined);

    return adapter === undefined ? undefined : { adapter, route: "granted-port" };
  }

  /** The one other granted port with the flashed port's USB ids, if exactly one exists. */
  private async grantedTwin(): Promise<SerialPort | undefined> {
    const { usbVendorId, usbProductId } = this.port.getInfo();
    const twins = (await this.access.grantedPorts()).filter((candidate) => {
      const info = candidate.getInfo();
      return (
        candidate !== this.port &&
        info.usbVendorId === usbVendorId &&
        info.usbProductId === usbProductId
      );
    });

    return twins.length === 1 ? twins[0] : undefined;
  }
}
