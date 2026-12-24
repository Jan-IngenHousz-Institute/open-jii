import { describe, expect, it } from "vitest";

import { FLASH_FAMILIES, FLASH_FAMILY_SPECS, isFlashFamily } from "./flash-families.ts";

describe("FLASH_FAMILY_SPECS", () => {
  it("flashes the two ESP32-C3 families from the ROM at 115200, as the MiniPAR uploader does", () => {
    for (const family of ["minipar", "ambit"] as const) {
      const spec = FLASH_FAMILY_SPECS[family];
      expect(spec).toMatchObject({ chip: "ESP32-C3", baudRate: 115200, useStub: false });
    }
  });

  it("lets esptool-js pick the entry for an Ambit, whose console is on a serial bridge", () => {
    expect(FLASH_FAMILY_SPECS.ambit.entry).toBe("classic");
  });

  it("flashes an Ambyte with the stub at 460800 and leaves through the watchdog", () => {
    expect(FLASH_FAMILY_SPECS.ambyte).toMatchObject({
      chip: "ESP32-S3",
      baudRate: 460800,
      useStub: true,
      exit: "watchdog",
    });
  });

  it("names the regions each release writes, at their offsets", () => {
    const offsets = (family: (typeof FLASH_FAMILIES)[number]) =>
      FLASH_FAMILY_SPECS[family].regions.map((region) => region.offset);

    expect(offsets("minipar")).toEqual([0x0, 0x8000, 0xe000, 0x10000]);
    expect(offsets("ambit")).toEqual([0x0, 0x8000, 0xe000, 0x10000]);
    expect(offsets("ambyte")).toEqual([0x0, 0x8000, 0xf000, 0x20000]);
  });

  it("protects the settings partition of both ESP32-C3 families", () => {
    for (const family of ["minipar", "ambit"] as const) {
      expect(FLASH_FAMILY_SPECS[family].protectedRanges).toContainEqual({
        name: "nvs",
        start: 0x9000,
        end: 0xe000,
      });
    }
  });

  it("lets only an Ambyte add a settings image at 0x9000 and a schedule image at 0x620000", () => {
    expect(FLASH_FAMILY_SPECS.ambyte.optionalRegions.map((region) => region.offset)).toEqual([
      0x9000, 0x620000,
    ]);
    expect(FLASH_FAMILY_SPECS.minipar.optionalRegions).toEqual([]);
    expect(FLASH_FAMILY_SPECS.ambit.optionalRegions).toEqual([]);
  });

  it("keys every spec by its own family", () => {
    for (const family of FLASH_FAMILIES) {
      expect(FLASH_FAMILY_SPECS[family].family).toBe(family);
    }
  });
});

describe("isFlashFamily", () => {
  it("accepts the three flashable families and nothing else", () => {
    expect(FLASH_FAMILIES.every(isFlashFamily)).toBe(true);
    expect(isFlashFamily("multispeq")).toBe(false);
    expect(isFlashFamily(undefined)).toBe(false);
  });
});
