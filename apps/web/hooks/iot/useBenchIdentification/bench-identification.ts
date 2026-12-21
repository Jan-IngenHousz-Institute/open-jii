import type { ReasonCodeDetails } from "@repo/api/shared/errors";
import type { FlashBootloader, FlashFamilySpec } from "@repo/iot";

/** Why the unit on the port was not taken for one of the family's, in the flash's reason codes. */
export type IdentificationRefusal =
  | { code: "BOOTLOADER_NO_ANSWER"; values: ReasonCodeDetails<"BOOTLOADER_NO_ANSWER"> }
  | { code: "WRONG_CHIP"; values: ReasonCodeDetails<"WRONG_CHIP"> };

export type BenchIdentity =
  | { outcome: "identified"; mac: string }
  | { outcome: "refused"; refusal: IdentificationRefusal };

/**
 * Which unit is on a bench port, read from its ROM bootloader: the chip and the factory MAC. A
 * blank unit answers like any other, since the bootloader needs no firmware. Nothing is written,
 * and the unit is reset out whatever it answered, so it boots what it had.
 */
export class BenchIdentification {
  constructor(
    private readonly bootloader: FlashBootloader,
    private readonly spec: FlashFamilySpec,
  ) {}

  async run(): Promise<BenchIdentity> {
    try {
      return await this.identify();
    } finally {
      await this.bootloader.leave().catch(() => undefined);
      await this.bootloader.close();
    }
  }

  private async identify(): Promise<BenchIdentity> {
    const unit = await this.bootloader.identify().catch(() => undefined);
    if (unit === undefined) {
      return { outcome: "refused", refusal: { code: "BOOTLOADER_NO_ANSWER", values: {} } };
    }

    if (unit.chip !== this.spec.chip) {
      return {
        outcome: "refused",
        refusal: { code: "WRONG_CHIP", values: { expected: this.spec.chip, reported: unit.chip } },
      };
    }

    return { outcome: "identified", mac: unit.mac };
  }
}
