import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { HANDED_READ_SECONDS, SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { BenchIdentification } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { BenchIdentity } from "@/hooks/iot/useBenchIdentification/bench-identification";
import type { GroupFlashMember } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { BenchFlashFamily } from "@/util/firmware-family";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

/** Reads the unit of a sitting that answered nothing: its chip, then what it runs and keeps. */
export class SittingUnitRead {
  private reset: ResetPort | undefined;

  /**
   * The unit's chip, from its ROM bootloader. The read resets the unit, which can come back on
   * another port, so the ports granted before it are noted.
   */
  async identify(family: BenchFlashFamily, port: SerialPort): Promise<BenchIdentity> {
    this.reset = { port, grantedBefore: await SERIAL_ACCESS[family].grantedPorts() };

    const spec = FLASH_FAMILY_SPECS[family];
    return new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
  }

  /**
   * An Ambyte's release is checked against what the unit keeps, and no connection of a sitting
   * asks one, so it is asked here, on its closed port. Any other member goes on as it is.
   */
  async asked(member: GroupFlashMember): Promise<GroupFlashMember> {
    const isUnasked = member.family === "ambyte" && member.storage.kind === "unknown";
    if (!isUnasked || member.source.kind !== "serial") {
      return member;
    }

    const { port } = member.source;
    const access = SERIAL_ACCESS.ambyte;
    const grantedBefore =
      this.reset?.port === port ? this.reset.grantedBefore : await access.grantedPorts();
    const restart = new SerialUnitRestart(port, grantedBefore, () => undefined, access);
    const answer = await restart.awaitUnit(access.now() + HANDED_READ_SECONDS * 1000);
    if (answer === undefined) {
      return member;
    }

    const { version, storage = member.storage } = answer.reply;
    return {
      ...member,
      source: { kind: "serial", port: answer.port },
      reported: version,
      storage,
    };
  }
}
