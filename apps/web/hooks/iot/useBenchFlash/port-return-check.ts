import type { FlashFamily, ITransportAdapter } from "@repo/iot";
import { GENERIC_SERIAL_DEFAULTS, identifyDevice } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

/** How the port came back after the flash reset the unit. */
export type PortReturnRoute = "same-port" | "granted-port" | "choose-again";

export interface PortReturn {
  route: PortReturnRoute;
  /** Whatever the unit printed in the first moments after the port opened, before anything was sent. */
  outputOnOpen: string;
  identity?: string;
  /** The MAC an Ambyte's `identity` reply reports. */
  identityMac?: string;
  error?: string;
}

const BOOT_WAIT_MS = 2000;
const LISTEN_MS = 1500;
const AMBYTE_IDENTITY_WAIT_MS = 5000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Opens the flashed unit's port again for an identification, the way a bench session would, and
 * records which port object answered and what the unit printed when it opened.
 */
export class PortReturnCheck {
  constructor(
    private readonly family: FlashFamily,
    private readonly port: SerialPort,
  ) {}

  async run(): Promise<PortReturn> {
    await sleep(BOOT_WAIT_MS);

    const reopened = await this.reopen();
    if (reopened === undefined) {
      return { route: "choose-again", outputOnOpen: "" };
    }

    const { adapter, route } = reopened;
    let outputOnOpen = "";
    adapter.onDataReceived((chunk) => {
      outputOnOpen += chunk;
    });
    await sleep(LISTEN_MS);

    try {
      const identified = await this.identify(adapter);
      return { route, outputOnOpen, ...identified };
    } catch (error) {
      return { route, outputOnOpen, error: error instanceof Error ? error.message : String(error) };
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }

  private async reopen(): Promise<
    { adapter: ITransportAdapter; route: PortReturnRoute } | undefined
  > {
    try {
      return {
        adapter: await WebSerialAdapter.connect(this.port, GENERIC_SERIAL_DEFAULTS),
        route: "same-port",
      };
    } catch {
      // A USB Serial/JTAG unit re-enumerates on reset, which can retire the old port object.
    }

    const { usbVendorId, usbProductId } = this.port.getInfo();
    const granted = (await navigator.serial?.getPorts()) ?? [];
    const sameDevice = granted.filter((candidate) => {
      const info = candidate.getInfo();
      return (
        candidate !== this.port &&
        info.usbVendorId === usbVendorId &&
        info.usbProductId === usbProductId
      );
    });

    if (sameDevice.length !== 1) {
      return undefined;
    }

    const [onlyMatch] = sameDevice;

    try {
      return {
        adapter: await WebSerialAdapter.connect(onlyMatch, GENERIC_SERIAL_DEFAULTS),
        route: "granted-port",
      };
    } catch {
      return undefined;
    }
  }

  private async identify(
    adapter: ITransportAdapter,
  ): Promise<Pick<PortReturn, "identity" | "identityMac">> {
    if (this.family === "ambyte") {
      return this.ambyteIdentity(adapter);
    }

    const { info } = await identifyDevice(adapter);
    const parts = [info.family, info.name, info.firmwareVersion].filter(
      (part) => part !== undefined && part !== "",
    );
    return { identity: parts.join(", ") };
  }

  /** The Ambyte console answers `identity` with one JSON line whose `mac` is the Wi-Fi station MAC. */
  private async ambyteIdentity(
    adapter: ITransportAdapter,
  ): Promise<Pick<PortReturn, "identity" | "identityMac">> {
    let received = "";
    adapter.onDataReceived((chunk) => {
      received += chunk;
    });
    await adapter.send("identity\r\n");

    const deadline = Date.now() + AMBYTE_IDENTITY_WAIT_MS;
    while (Date.now() < deadline) {
      const line = received.split(/\r?\n/).find((candidate) => candidate.startsWith('{"mac":'));
      if (line !== undefined) {
        const parsed: unknown = JSON.parse(line);
        const mac = isRecord(parsed) && typeof parsed.mac === "string" ? parsed.mac : undefined;
        return { identity: line, identityMac: mac };
      }
      await sleep(100);
    }

    throw new Error("the Ambyte did not answer identity within 5 seconds");
  }
}
