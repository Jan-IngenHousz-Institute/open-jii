import { AMBYTE_SERIAL_DEFAULTS, AmbyteDriver, AmbyteTransportError } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { WebSerialAdapter } from "@repo/iot/transport/web";

/** A console session on the port the restarted Ambyte answered on, closed when its work ends. */
export class SerialAmbyteConsole {
  constructor(private readonly portOf: () => SerialPort | undefined) {}

  async run<T>(work: (driver: AmbyteDriver) => Promise<T>): Promise<T> {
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
      return await work(driver);
    } finally {
      await adapter.disconnect().catch(() => undefined);
    }
  }
}
