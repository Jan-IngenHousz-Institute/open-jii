import type { SerialPort } from "@repo/iot/transport/web";

import type { RestartReport, UnitRestart } from "./bench-flash";
import type { SerialAccess, UnitReply } from "./web-serial-access";

/** How the port came back after the unit was reset. */
export type PortReturnRoute = "same-port" | "granted-port" | "choose-again";

/** A port whose unit was reset out, with the ports granted before that reset. */
export interface ResetPort {
  port: SerialPort;
  grantedBefore: readonly SerialPort[];
}

/** The port the unit answered on, and what it said there. */
export interface UnitAnswer {
  port: SerialPort;
  reply: UnitReply;
}

const RETRY_MS = 2000;
/** A USB Serial/JTAG unit is off the bus for a moment after its reset. */
const BOOT_WAIT_MS = 2000;

/**
 * Gets a reset unit's port back and asks the unit which firmware it runs, until it answers with
 * a version or the deadline passes. A USB Serial/JTAG unit drops off the bus on reset, so
 * the port comes back as the same object, as a newly granted port with the same ids, or only
 * once a person chooses it again. Every ESP32 on USB Serial/JTAG shares those ids, so a port
 * granted before the reset is another unit on the bench.
 */
export class SerialUnitRestart implements UnitRestart {
  private offered: SerialPort | undefined;
  private answered: SerialPort | undefined;

  constructor(
    private readonly port: SerialPort,
    private readonly grantedBefore: readonly SerialPort[],
    private readonly onRoute: (route: PortReturnRoute) => void,
    private readonly access: SerialAccess,
  ) {}

  /** Notes the ports granted before the unit is reset out. */
  static async watch(
    port: SerialPort,
    onRoute: (route: PortReturnRoute) => void,
    access: SerialAccess,
  ): Promise<SerialUnitRestart> {
    return new SerialUnitRestart(port, await access.grantedPorts(), onRoute, access);
  }

  /** The port a person chose again after neither route found it. */
  offer(port: SerialPort): void {
    this.offered = port;
  }

  /** The port the unit last answered on, once it has answered at all. */
  get answeredOn(): SerialPort | undefined {
    return this.answered;
  }

  async awaitReport(deadline: number): Promise<RestartReport> {
    return (await this.awaitUnit(deadline))?.reply ?? { printed: "" };
  }

  /**
   * The port the unit answered on with a version, or else the last one it answered on by the
   * deadline, keeping the last thing it printed; undefined when no port answered at all.
   */
  async awaitUnit(deadline: number): Promise<UnitAnswer | undefined> {
    let last: UnitAnswer | undefined;
    await this.access.pause(BOOT_WAIT_MS);

    while (this.access.now() < deadline) {
      const answer = await this.reopen();

      if (answer === undefined) {
        this.onRoute("choose-again");
      } else {
        this.answered = answer.port;
        this.onRoute(answer.route);

        if (answer.reply.version !== undefined) {
          return { port: answer.port, reply: answer.reply };
        }

        const printed = answer.reply.printed || (last?.reply.printed ?? "");
        last = { port: answer.port, reply: { printed, storage: answer.reply.storage } };
      }

      await this.access.pause(RETRY_MS);
    }

    return last;
  }

  private async reopen(): Promise<(UnitAnswer & { route: PortReturnRoute }) | undefined> {
    const offered = this.offered;
    if (offered !== undefined) {
      const reply = await this.access.read(offered);
      return reply === undefined ? undefined : { port: offered, reply, route: "choose-again" };
    }

    const same = await this.access.read(this.port);
    if (same !== undefined) {
      return { port: this.port, reply: same, route: "same-port" };
    }

    const granted = await this.grantedTwin();
    const reply = granted === undefined ? undefined : await this.access.read(granted);

    return granted === undefined || reply === undefined
      ? undefined
      : { port: granted, reply, route: "granted-port" };
  }

  /** The one port granted since the reset with the flashed port's USB ids, if exactly one exists. */
  private async grantedTwin(): Promise<SerialPort | undefined> {
    const { usbVendorId, usbProductId } = this.port.getInfo();
    const twins = (await this.access.grantedPorts()).filter((candidate) => {
      const info = candidate.getInfo();
      const isNew = candidate !== this.port && !this.grantedBefore.includes(candidate);
      return isNew && info.usbVendorId === usbVendorId && info.usbProductId === usbProductId;
    });

    return twins.length === 1 ? twins[0] : undefined;
  }
}
