import type { AmbyteClockReading } from "@repo/iot";
import { AMBYTE_SERIAL_DEFAULTS, AmbyteDriver, AmbyteTransportError } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

import type { AmbyteClock } from "./ambyte-unit-check";

/** `rtc set` on the port the restarted Ambyte answered on, in a console session of its own. */
export class SerialAmbyteClock implements AmbyteClock {
  constructor(private readonly portOf: () => SerialPort | undefined) {}

  async set(epochSeconds: number): Promise<AmbyteClockReading> {
    const port = this.portOf();
    if (port === undefined) {
      throw new AmbyteTransportError("The unit's port is gone");
    }

    const adapter = await WebSerialAdapter.connect(port, AMBYTE_SERIAL_DEFAULTS).catch(() => {
      throw new AmbyteTransportError("The unit's port did not open");
    });
    const driver = new AmbyteDriver();

    try {
      await driver.initialize(adapter);
      return await driver.setClock(epochSeconds);
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }
}
