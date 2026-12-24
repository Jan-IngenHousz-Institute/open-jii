import type { AmbyteClockReading } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import type { AmbyteClock } from "./ambyte-unit-check";
import { SerialAmbyteConsole } from "./serial-ambyte-console";

/** `rtc set` on the port the restarted Ambyte answered on, in a console session of its own. */
export class SerialAmbyteClock implements AmbyteClock {
  constructor(private readonly portOf: () => SerialPort | undefined) {}

  set(epochSeconds: number): Promise<AmbyteClockReading> {
    return new SerialAmbyteConsole(this.portOf).run((driver) => driver.setClock(epochSeconds));
  }
}
