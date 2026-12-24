import type { BootRead } from "@/components/iot-devices/calibration/wizard/calibration-sitting-boot-read";
import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import type { UnitAnswer } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { HANDED_READ_SECONDS, SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { BenchIdentification } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { BenchFlashFamily } from "@/util/firmware-family";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

/** Reads the unit of a sitting that answered nothing: its chip, then what an Ambyte runs and keeps. */
export class SittingUnitRead {
  constructor(
    private readonly family: BenchFlashFamily,
    private readonly port: SerialPort,
  ) {}

  /** The read resets the unit, which can come back on another port than it left. */
  async run(): Promise<BootRead> {
    const { family, port } = this;
    const grantedBefore = await SERIAL_ACCESS[family].grantedPorts();
    const spec = FLASH_FAMILY_SPECS[family];
    const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
    if (identity.outcome === "refused") {
      return { status: "refused", port, refusal: identity.refusal };
    }

    const answer = family === "ambyte" ? await this.askAmbyte(grantedBefore) : undefined;
    return {
      status: "read",
      mac: identity.mac,
      port: answer?.port ?? port,
      reported: answer?.reply.version,
      storage: answer?.reply.storage ?? { kind: "unknown" },
    };
  }

  /** No connection of a sitting recognises an Ambyte, and its release is checked against its storage. */
  private askAmbyte(grantedBefore: readonly SerialPort[]): Promise<UnitAnswer | undefined> {
    const access = SERIAL_ACCESS.ambyte;
    const restart = new SerialUnitRestart(this.port, grantedBefore, () => undefined, access);
    return restart.awaitUnit(access.now() + HANDED_READ_SECONDS * 1000);
  }
}
