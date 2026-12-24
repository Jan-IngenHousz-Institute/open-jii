import { BenchIdentification } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { BenchIdentity } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { BenchFlashFamily } from "@/util/firmware-family";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { SerialUnitRestart } from "./serial-unit-restart";
import type { SerialAccess } from "./web-serial-access";

const PORT_RETURN_SECONDS = 10;

/** Reads the chip of a unit that named no MAC in its bootloader, and finds the port it is on after. */
export class ChipRead {
  constructor(
    private readonly family: BenchFlashFamily,
    private readonly port: SerialPort,
    private readonly access: SerialAccess,
  ) {}

  /** Reading the chip resets the unit, which can come back as another port than it left. */
  async run(): Promise<{ identity: BenchIdentity; port: SerialPort }> {
    const { family, port, access } = this;
    const grantedBefore = await access.grantedPorts();

    const spec = FLASH_FAMILY_SPECS[family];
    const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
    if (identity.outcome === "refused") {
      return { identity, port };
    }

    const restart = new SerialUnitRestart(port, grantedBefore, () => undefined, access);
    const returned = await restart.awaitPort(access.now() + PORT_RETURN_SECONDS * 1000);
    return { identity, port: returned ?? port };
  }
}
