import type { SerialPort } from "@repo/iot/transport/web";

import type { RestartReport, UnitRestart } from "./bench-flash";
import type { SerialAccess, UnitReply } from "./web-serial-access";

/** How the port came back after the flash reset the unit. */
export type PortReturnRoute = "same-port" | "granted-port" | "choose-again";

const RETRY_MS = 2000;
/** A USB Serial/JTAG unit is off the bus for a moment after its reset. */
const BOOT_WAIT_MS = 2000;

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
    private readonly access: SerialAccess,
  ) {}

  /** The port a person chose again after neither route found it. */
  offer(port: SerialPort): void {
    this.offered = port;
  }

  async awaitReport(deadline: number): Promise<RestartReport> {
    let printed = "";
    await this.access.pause(BOOT_WAIT_MS);

    while (this.access.now() < deadline) {
      const answer = await this.reopen();

      if (answer === undefined) {
        this.onRoute("choose-again");
      } else {
        this.onRoute(answer.route);
        printed = answer.reply.printed || printed;

        if (answer.reply.version !== undefined) {
          return answer.reply;
        }
      }

      await this.access.pause(RETRY_MS);
    }

    return { printed };
  }

  private async reopen(): Promise<{ reply: UnitReply; route: PortReturnRoute } | undefined> {
    const offered = this.offered;
    if (offered !== undefined) {
      const reply = await this.access.read(offered);
      return reply === undefined ? undefined : { reply, route: "choose-again" };
    }

    const same = await this.access.read(this.port);
    if (same !== undefined) {
      return { reply: same, route: "same-port" };
    }

    const granted = await this.grantedTwin();
    const reply = granted === undefined ? undefined : await this.access.read(granted);

    return reply === undefined ? undefined : { reply, route: "granted-port" };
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
