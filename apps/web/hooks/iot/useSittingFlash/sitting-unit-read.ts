import type { BootRead } from "@/components/iot-devices/calibration/wizard/calibration-sitting-boot-read";
import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { BenchIdentification } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { BenchFlashFamily } from "@/util/firmware-family";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

const PORT_RETURN_SECONDS = 10;

/** Reads the chip of a sitting's unit that answered nothing, and finds the port it is on after. */
export class SittingUnitRead {
  constructor(
    private readonly family: BenchFlashFamily,
    private readonly port: SerialPort,
  ) {}

  /** Reading the chip resets the unit, which can come back as another port than it left. */
  async run(): Promise<BootRead> {
    const { family, port } = this;
    const access = SERIAL_ACCESS[family];
    const grantedBefore = await access.grantedPorts();

    const spec = FLASH_FAMILY_SPECS[family];
    const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
    if (identity.outcome === "refused") {
      return { status: "refused", port, refusal: identity.refusal };
    }

    const restart = new SerialUnitRestart(port, grantedBefore, () => undefined, access);
    const returned = await restart.awaitPort(access.now() + PORT_RETURN_SECONDS * 1000);
    return { status: "read", mac: identity.mac, port: returned ?? port };
  }
}
