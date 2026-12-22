import { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import { describe, expect, it } from "vitest";

import { FLASH_FAMILY_SPECS } from "@repo/iot";

import { BenchIdentification } from "./bench-identification";

const PARTITION_TABLE = new Uint8Array([0xaa, 0x50, 0x01, 0x02]);

function identifyOn(bootloader: FakeAmbitBootloader) {
  return new BenchIdentification(bootloader, FLASH_FAMILY_SPECS.ambit).run();
}

describe("BenchIdentification", () => {
  it("reads an Ambit's MAC in its bootloader, writes nothing and resets it out", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);

    const identity = await identifyOn(bootloader);

    expect(identity).toEqual({ outcome: "identified", mac: "94:a9:90:1c:2b:3d" });
    expect(bootloader.calls).toEqual(["identify", "leave", "close"]);
    expect(bootloader.hasWritten).toBe(false);
  });

  it("refuses a chip that is not the family's, writes nothing and resets it out", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.unit = { chip: "ESP32-S3", mac: "dc:da:0c:11:22:33" };

    const identity = await identifyOn(bootloader);

    expect(identity).toEqual({
      outcome: "refused",
      refusal: { code: "WRONG_CHIP", values: { expected: "ESP32-C3", reported: "ESP32-S3" } },
    });
    expect(bootloader.calls).toEqual(["identify", "leave", "close"]);
    expect(bootloader.hasWritten).toBe(false);
  });

  it("says the bootloader did not answer, and still resets the unit out", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.isSilent = true;

    const identity = await identifyOn(bootloader);

    expect(identity).toEqual({
      outcome: "refused",
      refusal: { code: "BOOTLOADER_NO_ANSWER", values: {} },
    });
    expect(bootloader.calls).toEqual(["identify", "leave", "close"]);
    expect(bootloader.hasWritten).toBe(false);
  });
});
