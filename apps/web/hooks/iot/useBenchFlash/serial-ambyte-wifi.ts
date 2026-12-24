import type { SerialPort } from "@repo/iot/transport/web";

import type { AmbyteWifi, AskAmbyteWifi } from "./ambyte-wifi-check";
import { SerialAmbyteConsole } from "./serial-ambyte-console";

/**
 * `status` on the port the restarted Ambyte answered on. One session holds for every question,
 * since opening the port can reset the unit, which then starts joining again.
 */
export class SerialAmbyteWifi implements AmbyteWifi {
  constructor(private readonly portOf: () => SerialPort | undefined) {}

  during<T>(work: (ask: AskAmbyteWifi) => Promise<T>): Promise<T> {
    return new SerialAmbyteConsole(this.portOf).run((driver) => work(() => driver.wifi()));
  }
}
