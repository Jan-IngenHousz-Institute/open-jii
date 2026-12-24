import type { BenchFlashFamily } from "@/util/firmware-family";

import { identifyUnit } from "@repo/api/domains/iot/iot.schema";
import type { SerialPort } from "@repo/iot/transport/web";

import type { RestartReport, UnitRestart } from "./bench-flash";
import type { SerialAccess, UnitReply } from "./web-serial-access";

/** How the port came back after the unit was reset; `silent` when it did, with a unit printing nothing. */
export type PortReturnRoute = "same-port" | "granted-port" | "choose-again" | "silent";

/**
 * A port whose unit was read in its bootloader and reset out, with the MAC its chip gave and the
 * ports granted before that reset.
 */
export interface ResetPort {
  port: SerialPort;
  mac: string;
  grantedBefore: readonly SerialPort[];
}

/** The port the unit answered on, and what it said there. */
export interface UnitAnswer {
  port: SerialPort;
  reply: UnitReply;
}

/** The registered unit a port is meant to hold. */
export interface ExpectedUnit {
  serialNumber: string;
  family: BenchFlashFamily;
}

/**
 * The MAC the unit on a port names when it is another unit than the expected one. A unit that
 * names none, or whose device's serial is no address, is told apart by its bootloader.
 */
export function otherSerialOf(
  reply: Pick<UnitReply, "serial">,
  { serialNumber, family }: ExpectedUnit,
): string | undefined {
  const unit = identifyUnit(reply.serial?.trim(), serialNumber, family);
  return unit.kind === "mismatch" ? unit.reported : undefined;
}

const RETRY_MS = 2000;
/** A USB Serial/JTAG unit is off the bus for a moment after its reset. */
const BOOT_WAIT_MS = 2000;
/** The firmware's own tool leaves the port alone this long after resetting a silent unit again. */
const SECOND_BOOT_WAIT_MS = 5000;

/**
 * Gets a reset unit's port back and asks the unit which firmware it runs, until it answers with
 * a version or the deadline passes. A USB Serial/JTAG unit drops off the bus on reset, so
 * the port comes back as the same object, as a newly granted port with the same ids, or only
 * once a person chooses it again. Every ESP32 on USB Serial/JTAG shares those ids, so a port
 * granted before the reset is another unit on the bench. A unit that stays silent is reset once
 * more, because the first reset can leave it in its downloader.
 */
export class SerialUnitRestart implements UnitRestart {
  private offered: SerialPort | undefined;
  private answered: SerialPort | undefined;
  private otherSerial: string | undefined;
  /** What the unit printed last, also when its port went before it answered. */
  private printed = "";
  private wasResetAgain = false;
  private readonly unwanted = new AbortController();

  constructor(
    private readonly port: SerialPort,
    private readonly grantedBefore: readonly SerialPort[],
    private readonly onRoute: (route: PortReturnRoute) => void,
    private readonly access: SerialAccess,
    private readonly expected?: ExpectedUnit,
    private readonly resetAgain?: (port: SerialPort) => Promise<void>,
  ) {}

  /** Notes the ports granted before the unit is reset out. */
  static async watch(
    port: SerialPort,
    onRoute: (route: PortReturnRoute) => void,
    access: SerialAccess,
    expected: ExpectedUnit,
    resetAgain?: (port: SerialPort) => Promise<void>,
  ): Promise<SerialUnitRestart> {
    const grantedBefore = await access.grantedPorts();
    return new SerialUnitRestart(port, grantedBefore, onRoute, access, expected, resetAgain);
  }

  /** The port a person chose again after neither route found it. */
  offer(port: SerialPort): void {
    this.offered = port;
  }

  /** Ends a search nobody waits for any more, and lets go of the port it holds. */
  stop(): void {
    this.unwanted.abort();
  }

  isStopped(): boolean {
    return this.unwanted.signal.aborted;
  }

  /** Whether a port is the unit's own: the one it left on, came back on, or was chosen for it. */
  uses(port: SerialPort): boolean {
    return port === this.port || port === this.offered || port === this.answered;
  }

  /** The port the unit last answered on, once it has answered at all. */
  get answeredOn(): SerialPort | undefined {
    return this.answered;
  }

  /**
   * Another unit's answer is passed over, so the expected one can still come back. The unit is held
   * to the MAC of its chip once that is known, since a registered serial may be no address.
   */
  async awaitReport(deadline: number, chipMac?: string): Promise<RestartReport> {
    const { expected } = this;
    const unit = expected && { ...expected, serialNumber: chipMac ?? expected.serialNumber };
    const answer = await this.search(deadline, unit);
    return answer?.reply ?? { printed: this.printed, otherSerial: this.otherSerial };
  }

  /**
   * The port a unit answered on with a version or as another family, whichever unit it is, or else
   * the last one it answered on by the deadline, keeping the last thing it printed; undefined when
   * no port answered at all, or once the search was stopped.
   */
  awaitUnit(deadline: number): Promise<UnitAnswer | undefined> {
    return this.search(deadline);
  }

  /** The port the unit is back on, without asking it anything; undefined when none is by the deadline. */
  async awaitPort(deadline: number): Promise<SerialPort | undefined> {
    await this.access.pause(BOOT_WAIT_MS);

    while (this.access.now() < deadline) {
      const granted = await this.access.grantedPorts();
      const samePort = granted.includes(this.port) ? this.port : undefined;
      const returned = (await this.grantedTwin()) ?? samePort;
      if (returned !== undefined) {
        return returned;
      }

      await this.access.pause(RETRY_MS);
    }

    return undefined;
  }

  private async search(deadline: number, expected?: ExpectedUnit): Promise<UnitAnswer | undefined> {
    let last: (Pick<UnitAnswer, "port"> & Pick<UnitReply, "storage">) | undefined;
    await this.access.pause(BOOT_WAIT_MS);

    while (!this.isStopped() && this.access.now() < deadline) {
      const answer = await this.reopen();
      if (this.isStopped()) {
        return undefined;
      }

      const otherSerial = answer && expected && otherSerialOf(answer.reply, expected);

      if (answer === undefined) {
        this.onRoute("choose-again");
      } else if (otherSerial !== undefined) {
        this.otherSerial = otherSerial;
        if (answer.port === this.offered) {
          this.offered = undefined;
        }
        this.onRoute("choose-again");
      } else {
        const isSilent = answer.reply.isSilent === true;
        this.answered = answer.port;
        this.onRoute(isSilent ? "silent" : answer.route);

        if (isSilent) {
          await this.resetOnceMore(answer.port);
        }

        const isOtherFamily = expected === undefined && answer.reply.otherFamily !== undefined;
        if (answer.reply.version !== undefined || isOtherFamily) {
          return { port: answer.port, reply: answer.reply };
        }

        this.keepPrinted(answer.reply.printed);
        last = { port: answer.port, storage: answer.reply.storage };
      }

      await this.access.pause(RETRY_MS);
    }

    if (this.isStopped()) {
      return undefined;
    }
    return last && { port: last.port, reply: { printed: this.printed, storage: last.storage } };
  }

  private read(port: SerialPort): Promise<UnitReply | undefined> {
    return this.access.read(port, {
      onLost: (printed) => this.keepPrinted(printed),
      signal: this.unwanted.signal,
    });
  }

  private keepPrinted(printed: string): void {
    this.printed = printed || this.printed;
  }

  private async resetOnceMore(port: SerialPort): Promise<void> {
    if (this.resetAgain === undefined || this.wasResetAgain) {
      return;
    }

    this.wasResetAgain = true;
    await this.resetAgain(port);
    await this.access.pause(SECOND_BOOT_WAIT_MS);
  }

  // A port a person chose is gone too once its unit is unplugged, so the other routes stay open.
  private async reopen(): Promise<(UnitAnswer & { route: PortReturnRoute }) | undefined> {
    const offered = this.offered;
    const chosen = offered === undefined ? undefined : await this.read(offered);
    if (offered !== undefined && chosen !== undefined) {
      return { port: offered, reply: chosen, route: "choose-again" };
    }

    const same = await this.read(this.port);
    if (same !== undefined) {
      return { port: this.port, reply: same, route: "same-port" };
    }

    const granted = await this.grantedTwin();
    const reply = granted === undefined ? undefined : await this.read(granted);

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
