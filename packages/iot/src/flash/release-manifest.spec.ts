import { describe, expect, it } from "vitest";

import { ReleaseManifest, ReleaseManifestError } from "./release-manifest.ts";

// Trimmed from the published Ambit v1.4.0 `manifest.json`.
const AMBIT_MANIFEST = {
  name: "ambit-iot",
  version: "1.4.0",
  chip: "esp32c3",
  flash: [
    { file: "bootloader.bin", offset: "0x0", size: 13248, sha256: "30d47a" },
    { file: "partitions.bin", offset: "0x8000", size: 3072, sha256: "148b95" },
    { file: "boot_app0.bin", offset: "0xe000", size: 8192, sha256: "f94c5d" },
    { file: "ambit-fw-v1.4.0.bin", offset: "0x10000", size: 449712, sha256: "060b91" },
  ],
  ota: { file: "ambit-fw-v1.4.0.bin" },
};

// The `flasher_args.json` inside ambyte-iot-v2.25.1.zip, keys in the order ESP-IDF wrote them.
const AMBYTE_FLASHER_ARGS = {
  flash_settings: { flash_mode: "dio", flash_size: "keep", flash_freq: "80m" },
  flash_files: {
    "0x0": "bootloader/bootloader.bin",
    "0x20000": "ambyte-iot.bin",
    "0x8000": "partition_table/partition-table.bin",
    "0xf000": "ota_data_initial.bin",
  },
  extra_esptool_args: { after: "hard_reset", before: "default_reset", stub: true, chip: "esp32s3" },
};

describe("ReleaseManifest", () => {
  it("reads an Ambit manifest's files, offsets and hashes", () => {
    const manifest = ReleaseManifest.fromAmbit(AMBIT_MANIFEST);

    expect(manifest.files).toEqual([
      { path: "bootloader.bin", offset: 0x0, sha256: "30d47a" },
      { path: "partitions.bin", offset: 0x8000, sha256: "148b95" },
      { path: "boot_app0.bin", offset: 0xe000, sha256: "f94c5d" },
      { path: "ambit-fw-v1.4.0.bin", offset: 0x10000, sha256: "060b91" },
    ]);
    expect(manifest.settings).toEqual({ flashMode: "keep", flashFreq: "keep", flashSize: "keep" });
  });

  it("reads an Ambyte's flasher_args.json sorted by offset, with its flash settings", () => {
    const manifest = ReleaseManifest.fromAmbyte(AMBYTE_FLASHER_ARGS);

    expect(manifest.files.map((file) => [file.offset, file.path])).toEqual([
      [0x0, "bootloader/bootloader.bin"],
      [0x8000, "partition_table/partition-table.bin"],
      [0xf000, "ota_data_initial.bin"],
      [0x20000, "ambyte-iot.bin"],
    ]);
    expect(manifest.settings).toEqual({ flashMode: "dio", flashFreq: "80m", flashSize: "keep" });
  });

  it("refuses a manifest without a file list", () => {
    expect(() => ReleaseManifest.fromAmbit({ name: "ambit-iot" })).toThrow(ReleaseManifestError);
    expect(() => ReleaseManifest.fromAmbyte({ app: {} })).toThrow(ReleaseManifestError);
  });

  it("refuses an entry whose offset is not hexadecimal", () => {
    expect(() =>
      ReleaseManifest.fromAmbit({ flash: [{ file: "bootloader.bin", offset: "0" }] }),
    ).toThrow("manifest.json has a flash entry without a file or offset");
    expect(() => ReleaseManifest.fromAmbyte({ flash_files: { "65536": "app.bin" } })).toThrow(
      "flasher_args.json has an unreadable entry at 65536",
    );
  });
});
