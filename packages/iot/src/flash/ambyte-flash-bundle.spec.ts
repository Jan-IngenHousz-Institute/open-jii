import { describe, expect, it } from "vitest";

import { AmbyteFlashBundle, AmbyteFlashBundleError } from "./ambyte-flash-bundle.ts";

// The layout the firmware's release build writes, as its desktop flashing reads it.
const FLASHER_ARGS = {
  flash_files: {
    "0x20000": "ambyte-iot.bin",
    "0x0": "bootloader/bootloader.bin",
    "0x8000": "partition_table/partition-table.bin",
    "0xf000": "ota_data_initial.bin",
  },
  flash_settings: { flash_mode: "dio", flash_size: "16MB", flash_freq: "80m" },
  extra_esptool_args: { chip: "esp32s3" },
};

describe("AmbyteFlashBundle", () => {
  it("reads each image's path and offset, and takes the release's version", () => {
    const bundle = AmbyteFlashBundle.parse(FLASHER_ARGS, "2.9.0");

    expect(bundle.version).toBe("2.9.0");
    expect(bundle.files).toEqual([
      { file: "ambyte-iot.bin", offset: 0x20000 },
      { file: "bootloader/bootloader.bin", offset: 0x0 },
      { file: "partition_table/partition-table.bin", offset: 0x8000 },
      { file: "ota_data_initial.bin", offset: 0xf000 },
    ]);
  });

  it("refuses flasher args without flash files", () => {
    expect(() => AmbyteFlashBundle.parse({ flash_files: {} }, "2.9.0")).toThrow(
      AmbyteFlashBundleError,
    );
    expect(() => AmbyteFlashBundle.parse([], "2.9.0")).toThrow(AmbyteFlashBundleError);
  });

  it("refuses an entry whose offset is not hex", () => {
    expect(() =>
      AmbyteFlashBundle.parse({ flash_files: { "131072": "ambyte-iot.bin" } }, "2.9.0"),
    ).toThrow(AmbyteFlashBundleError);
  });

  it("tells a firmware bundle from the repository's other assets", () => {
    expect(AmbyteFlashBundle.isBundleAsset("ambyte-iot-v2.9.0.zip")).toBe(true);
    expect(AmbyteFlashBundle.isBundleAsset("firmware.bin")).toBe(false);
    expect(AmbyteFlashBundle.isBundleAsset("default.yaml.manifest.json")).toBe(false);
  });
});
