import { describe, expect, it } from "vitest";

import { AmbitManifest, AmbitManifestError } from "./ambit-manifest.ts";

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

describe("AmbitManifest", () => {
  it("reads the version and each image's asset, offset and lower-case SHA-256", () => {
    const manifest = AmbitManifest.parse(AMBIT_MANIFEST);

    expect(manifest.version).toBe("1.4.0");
    expect(manifest.files).toEqual([
      { file: "bootloader.bin", offset: 0x0, sha256: digest("a") },
      { file: "partitions.bin", offset: 0x8000, sha256: digest("b") },
      { file: "boot_app0.bin", offset: 0xe000, sha256: digest("c") },
      { file: "ambit-fw-v1.4.0.bin", offset: 0x10000, sha256: digest("d") },
    ]);
    expect(manifest.fileAt(0x8000)?.file).toBe("partitions.bin");
  });

  it("refuses a manifest without a version", () => {
    expect(() => AmbitManifest.parse({ ...AMBIT_MANIFEST, version: " " })).toThrow(
      AmbitManifestError,
    );
  });

  it("refuses an image it cannot check", () => {
    const flash = [{ file: "bootloader.bin", offset: "0x0", size: 13248 }];

    expect(() => AmbitManifest.parse({ ...AMBIT_MANIFEST, flash })).toThrow(
      "manifest.json has a flash entry without a file, offset or SHA-256",
    );
  });

  it("refuses a manifest with nothing to flash", () => {
    expect(() => AmbitManifest.parse({ ...AMBIT_MANIFEST, flash: [] })).toThrow(
      "manifest.json has no flash list",
    );
  });
});
