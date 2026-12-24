import { describe, expect, it } from "vitest";

import { FLASH_FAMILY_SPECS } from "./flash-families.ts";
import { FlashManifest, FlashManifestError } from "./flash-manifest.ts";
import { FlashPlan } from "./flash-plan.ts";

const digest = (fill: string) => fill.repeat(64);

// The shape the Ambit release workflow writes, with the published v1.4.0 offsets.
const AMBIT_MANIFEST = {
  name: "ambit-iot",
  version: "1.4.0",
  chip: "esp32c3",
  flash: [
    { file: "bootloader.bin", offset: "0x0", size: 13248, sha256: digest("a") },
    { file: "partitions.bin", offset: "0x8000", size: 3072, sha256: digest("B") },
    { file: "boot_app0.bin", offset: "0xe000", size: 8192, sha256: digest("c") },
    { file: "ambit-fw-v1.4.0.bin", offset: "0x10000", size: 449712, sha256: digest("d") },
  ],
  ota: { file: "ambit-fw-v1.4.0.bin" },
};

// The manifest.json of MiniPAR v1.7.1, as published.
const MINIPAR_MANIFEST = {
  name: "minipar",
  version: "1.7.1",
  chip: "esp32c3",
  flash: [
    {
      file: "bootloader.bin",
      offset: "0x0",
      size: 19456,
      sha256: "e9a54c782f93755dd80053f50857a5022fe094c553ef54b06441e029da8a9fbb",
    },
    {
      file: "partitions.bin",
      offset: "0x8000",
      size: 3072,
      sha256: "148b959cbff1c38aa8e1d5c0ba9d612c54997b945e56a63f41223eef650653a1",
    },
    {
      file: "boot_app0.bin",
      offset: "0xe000",
      size: 8192,
      sha256: "f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0",
    },
    {
      file: "minipar-fw-v1.7.1.bin",
      offset: "0x10000",
      size: 398688,
      sha256: "b512d149937bb68cd894cc73ea18f24381df5b72bb90c3171e9c59eadbd2932a",
    },
  ],
  ota: { file: "minipar-fw-v1.7.1.bin" },
};

describe("FlashManifest", () => {
  it("reads the version and each image's asset, offset and lower-case SHA-256", () => {
    const manifest = FlashManifest.parse(AMBIT_MANIFEST);

    expect(manifest.version).toBe("1.4.0");
    expect(manifest.files).toEqual([
      { file: "bootloader.bin", offset: 0x0, sha256: digest("a") },
      { file: "partitions.bin", offset: 0x8000, sha256: digest("b") },
      { file: "boot_app0.bin", offset: 0xe000, sha256: digest("c") },
      { file: "ambit-fw-v1.4.0.bin", offset: 0x10000, sha256: digest("d") },
    ]);
    expect(manifest.fileAt(0x8000)?.file).toBe("partitions.bin");
  });

  it("reads the published MiniPAR manifest, with one image for each region the family writes", () => {
    const manifest = FlashManifest.parse(MINIPAR_MANIFEST);
    const { regions } = FLASH_FAMILY_SPECS.minipar;

    expect(manifest.version).toBe("1.7.1");
    expect(manifest.files.map((file) => file.offset)).toEqual(
      regions.map((region) => region.offset),
    );

    const images = MINIPAR_MANIFEST.flash.map((entry) => ({
      name: entry.file,
      offset: Number(entry.offset),
      data: new Uint8Array(entry.size),
    }));
    const plan = FlashPlan.for("minipar", images);

    const reachesSettings = plan.images
      .map(FlashPlan.erasedRange)
      .some((erased) => erased.start < 0xe000 && erased.end > 0x9000);
    expect(plan.images).toHaveLength(4);
    expect(reachesSettings).toBe(false);
  });

  it("refuses a manifest without a version", () => {
    expect(() => FlashManifest.parse({ ...AMBIT_MANIFEST, version: " " })).toThrow(
      FlashManifestError,
    );
  });

  it("refuses an image it cannot check", () => {
    const flash = [{ file: "bootloader.bin", offset: "0x0", size: 13248 }];

    expect(() => FlashManifest.parse({ ...AMBIT_MANIFEST, flash })).toThrow(
      "manifest.json has a flash entry without a file, offset or SHA-256",
    );
  });

  it("refuses a manifest with nothing to flash", () => {
    expect(() => FlashManifest.parse({ ...AMBIT_MANIFEST, flash: [] })).toThrow(
      "manifest.json has no flash list",
    );
  });
});
