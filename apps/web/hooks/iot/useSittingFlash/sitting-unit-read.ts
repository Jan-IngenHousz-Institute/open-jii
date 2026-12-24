import type { BootRead } from "@/components/iot-devices/calibration/wizard/calibration-sitting-boot-read";
import { ChipRead } from "@/hooks/iot/useBenchFlash/chip-read";
import { SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { SerialPort } from "@repo/iot/transport/web";

/** Reads the chip of a sitting's unit that answered nothing, and finds the port it is on after. */
export class SittingUnitRead {
  constructor(
    private readonly family: BenchFlashFamily,
    private readonly port: SerialPort,
  ) {}

  async run(): Promise<BootRead> {
    const { identity, port } = await new ChipRead(
      this.family,
      this.port,
      SERIAL_ACCESS[this.family],
    ).run();

    return identity.outcome === "refused"
      ? { status: "refused", port, refusal: identity.refusal }
      : { status: "read", mac: identity.mac, port };
  }
}
