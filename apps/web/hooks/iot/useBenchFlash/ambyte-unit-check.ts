import type { AmbyteClockReading, AmbyteScheduleState } from "@repo/iot";
import { AmbyteRefusal, AmbyteTransportError, AmbyteUnknownOutcome } from "@repo/iot";

import type { RestartReport, UnitCheck, UnitCheckResult } from "./bench-flash";

/**
 * How `rtc set` ended. A refusal leaves the unit on the image's build time until it takes
 * network time; an unknown outcome or a lost link says nothing about the clock either way.
 */
export type AmbyteClockOutcome =
  | { outcome: "set"; utc: string }
  | { outcome: "refused"; unitMessage?: string }
  | { outcome: "unknown" }
  | { outcome: "unreachable" };

/**
 * The firmware says whether it joined Wi-Fi only through `status`, outside console contract v1
 * (usb-maintenance.md, "Reboot and verify"), and never whether it reached the broker, so the
 * connection is not checked.
 */
export type AmbyteConnectionCheck = "notChecked";

/** What the restarted Ambyte reported once it named this device's thing name. */
export interface AmbyteUnitReport {
  firmware: string | null;
  schedule: AmbyteScheduleState;
  clock: AmbyteClockOutcome;
  connection: AmbyteConnectionCheck;
}

export interface AmbyteClock {
  /** `rtc set` on the restarted unit's console; throws the driver's errors. */
  set(epochSeconds: number): Promise<AmbyteClockReading>;
}

/**
 * The success check after an Ambyte's restart: `identity` must name the thing name the written
 * credentials belong to, then the clock is set. The clock never fails the flash.
 */
export class AmbyteUnitCheck implements UnitCheck {
  constructor(
    private readonly thingName: string,
    private readonly clock: AmbyteClock,
    private readonly now: () => number = Date.now,
  ) {}

  async run({ identity }: RestartReport): Promise<UnitCheckResult> {
    const reported = identity?.thingName ?? null;
    if (identity === undefined || reported === null) {
      return {
        outcome: "failed",
        failure: { step: "check_identity", code: "THING_NAME_UNREADABLE", values: {} },
      };
    }

    const isOtherThing = reported !== this.thingName;
    if (isOtherThing) {
      return {
        outcome: "failed",
        failure: {
          step: "check_identity",
          code: "THING_NAME_MISMATCH",
          values: { expected: this.thingName, reported },
        },
      };
    }

    return {
      outcome: "passed",
      unit: {
        firmware: identity.firmware,
        schedule: identity.schedule,
        clock: await this.setClock(),
        connection: "notChecked",
      },
    };
  }

  private async setClock(): Promise<AmbyteClockOutcome> {
    try {
      const reading = await this.clock.set(Math.floor(this.now() / 1000));
      return { outcome: "set", utc: reading.utc };
    } catch (error) {
      return clockOutcomeOf(error);
    }
  }
}

function clockOutcomeOf(error: unknown): AmbyteClockOutcome {
  if (error instanceof AmbyteRefusal) {
    const unitMessage = error.unitMessage?.trim();
    return unitMessage ? { outcome: "refused", unitMessage } : { outcome: "refused" };
  }
  if (error instanceof AmbyteUnknownOutcome) {
    return { outcome: "unknown" };
  }
  if (error instanceof AmbyteTransportError) {
    return { outcome: "unreachable" };
  }
  throw error;
}
