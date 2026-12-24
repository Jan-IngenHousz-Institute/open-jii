import type { AmbyteWifiReading } from "@repo/iot";
import { AmbyteRefusal } from "@repo/iot";

import type { UnitNetworkCheck } from "./bench-flash";
import type { SerialAccess } from "./web-serial-access";

/**
 * Whether the restarted unit joined one of the networks its settings hold. A unit that did not
 * say, or whose link was lost, was not checked.
 */
export type AmbyteWifiOutcome =
  | { outcome: "joined"; networks: readonly string[] }
  | { outcome: "notJoined"; networks: readonly string[]; seconds: number }
  | { outcome: "notChecked"; unitMessage?: string };

export type AskAmbyteWifi = () => Promise<AmbyteWifiReading | null>;

export interface AmbyteWifi {
  /** Holds the restarted unit's console open while `work` asks `status`; throws the driver's errors. */
  during<T>(work: (ask: AskAmbyteWifi) => Promise<T>): Promise<T>;
}

/**
 * The firmware retries a join the access point rejected 2, 12 and 42 s after the first rejection
 * and gives one join 10 s (components/wifi_manager/wifi_manager.c), so a unit that has not joined
 * by now most likely will not at this bench.
 */
export const JOIN_WAIT_SECONDS = 60;

const ASK_AGAIN_MS = 2000;

/** Asks a restarted Ambyte whether it joined its Wi-Fi, until it did or the wait is over. */
export class AmbyteWifiCheck implements UnitNetworkCheck {
  constructor(
    private readonly networks: readonly string[],
    private readonly wifi: AmbyteWifi,
    private readonly clock: Pick<SerialAccess, "now" | "pause">,
  ) {}

  async run(): Promise<AmbyteWifiOutcome> {
    try {
      const last = await this.wifi.during((ask) => this.awaitJoin(ask));
      if (last === null) {
        return { outcome: "notChecked" };
      }

      return last.connected
        ? { outcome: "joined", networks: this.networks }
        : { outcome: "notJoined", networks: this.networks, seconds: JOIN_WAIT_SECONDS };
    } catch (error) {
      // The write is recorded by now, so whatever ends the questions leaves only them open.
      const unitMessage = error instanceof AmbyteRefusal ? error.unitMessage?.trim() : undefined;
      return unitMessage ? { outcome: "notChecked", unitMessage } : { outcome: "notChecked" };
    }
  }

  /** The reading that says joined, or else the last one the unit gave; null when it gave none. */
  private async awaitJoin(ask: AskAmbyteWifi): Promise<AmbyteWifiReading | null> {
    const deadline = this.clock.now() + JOIN_WAIT_SECONDS * 1000;
    let last = await ask();

    while (last?.connected !== true && this.clock.now() < deadline) {
      await this.clock.pause(ASK_AGAIN_MS);
      last = (await ask()) ?? last;
    }
    return last;
  }
}
