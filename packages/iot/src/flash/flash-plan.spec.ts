import { describe, expect, it } from "vitest";

import type { FlashImage } from "./flash-plan.ts";
import { FlashPlan, FlashRefusedError } from "./flash-plan.ts";

const image = (name: string, offset: number, length: number): FlashImage => ({
  name,
  offset,
  data: new Uint8Array(length).fill(0xaa),
});

const miniparRelease = () => [
  image("bootloader.bin", 0x0, 13248),
  image("partitions.bin", 0x8000, 3072),
  image("boot_app0.bin", 0xe000, 8192),
  image("minipar-fw-v1.7.1.bin", 0x10000, 340688),
];

const ambitRelease = () => [
  image("bootloader.bin", 0x0, 13248),
  image("partitions.bin", 0x8000, 3072),
  image("boot_app0.bin", 0xe000, 8192),
  image("ambit-fw-v1.4.0.bin", 0x10000, 449712),
];

const ambyteRelease = () => [
  image("bootloader/bootloader.bin", 0x0, 21072),
  image("partition_table/partition-table.bin", 0x8000, 3072),
  image("ota_data_initial.bin", 0xf000, 8192),
  image("ambyte-iot.bin", 0x20000, 1880064),
];

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof FlashRefusedError) {
      return error.reason;
    }
    throw error;
  }
  return undefined;
};

describe("FlashPlan", () => {
  it("accepts each family's real release layout and sorts it by offset", () => {
    const plan = FlashPlan.for("minipar", [...miniparRelease()].reverse());

    expect(plan.images.map((entry) => entry.offset)).toEqual([0x0, 0x8000, 0xe000, 0x10000]);
    expect(FlashPlan.for("ambit", ambitRelease()).images).toHaveLength(4);
    expect(FlashPlan.for("ambyte", ambyteRelease()).totalBytes).toBe(21072 + 3072 + 8192 + 1880064);
  });

  it("refuses a MiniPAR image at 0x9000, where par_coeffs lives", () => {
    const reason = refusal(() =>
      FlashPlan.for("minipar", [...miniparRelease(), image("nvs.bin", 0x9000, 0x5000)]),
    );

    expect(reason).toBe("unknown-offset");
  });

  it("refuses an Ambit image whose erased sectors reach the settings partition", () => {
    const longPartitionTable = image("partitions.bin", 0x8000, 0x1001);
    const reason = refusal(() =>
      FlashPlan.for("ambit", [
        ...ambitRelease().filter((entry) => entry.offset !== 0x8000),
        longPartitionTable,
      ]),
    );

    expect(reason).toBe("protected-range");
  });

  it("names the protected range and the erased span in the refusal", () => {
    const run = () =>
      FlashPlan.for("minipar", [
        image("bootloader.bin", 0x0, 13248),
        image("partitions.bin", 0x8000, 0x2000),
        image("firmware.bin", 0x10000, 329120),
      ]);

    expect(run).toThrow(
      "partitions.bin would erase 0x8000 to 0xa000, which reaches minipar's nvs at 0x9000",
    );
  });

  it("refuses an Ambyte write into its storage partition", () => {
    const appIntoStorage = image("ambyte-iot.bin", 0x620000, 0x90000);
    const reason = refusal(() => FlashPlan.for("ambyte", [...ambyteRelease(), appIntoStorage]));

    expect(reason).toBe("protected-range");
  });

  it("takes an Ambyte's settings and schedule images in the same plan as its release", () => {
    const plan = FlashPlan.for("ambyte", [
      ...ambyteRelease(),
      image("nvs.bin", 0x9000, 0x6000),
      image("littlefs.bin", 0x620000, 0x80000),
    ]);

    expect(plan.images.map((entry) => entry.offset)).toEqual([
      0x0, 0x8000, 0x9000, 0xf000, 0x20000, 0x620000,
    ]);
  });

  it("refuses a settings image that would erase into otadata", () => {
    const reason = refusal(() =>
      FlashPlan.for("ambyte", [...ambyteRelease(), image("nvs.bin", 0x9000, 0x6001)]),
    );

    expect(reason).toBe("overlapping-images");
  });

  it("takes an Ambyte's settings image alone over the release it runs", () => {
    const plan = FlashPlan.optionalOnly("ambyte", [image("settings", 0x9000, 0x6000)]);

    expect(plan.images.map((entry) => entry.offset)).toEqual([0x9000]);
  });

  it("refuses a release image among the images written alone", () => {
    const reason = refusal(() =>
      FlashPlan.optionalOnly("ambyte", [
        image("settings", 0x9000, 0x6000),
        image("ambyte-iot.bin", 0x20000, 1880064),
      ]),
    );

    expect(reason).toBe("release-region");
  });

  it("refuses a settings image alone that would erase into otadata", () => {
    const reason = refusal(() =>
      FlashPlan.optionalOnly("ambyte", [image("settings", 0x9000, 0x6001)]),
    );

    expect(reason).toBe("release-region");
  });

  it("refuses a release with a region missing", () => {
    const reason = refusal(() => FlashPlan.for("ambit", ambitRelease().slice(0, 3)));

    expect(reason).toBe("missing-region");
  });

  it("refuses an offset off a sector boundary", () => {
    const reason = refusal(() =>
      FlashPlan.for("minipar", [...miniparRelease(), image("stray.bin", 0x10800, 16)]),
    );

    expect(reason).toBe("unaligned-offset");
  });

  it("refuses an empty image", () => {
    const reason = refusal(() =>
      FlashPlan.for("minipar", [
        image("bootloader.bin", 0x0, 0),
        image("partitions.bin", 0x8000, 3072),
        image("firmware.bin", 0x10000, 329120),
      ]),
    );

    expect(reason).toBe("empty-image");
  });

  it("rounds an image up to whole sectors for its erased range", () => {
    expect(FlashPlan.erasedRange(image("partitions.bin", 0x8000, 3072))).toEqual({
      name: "partitions.bin",
      start: 0x8000,
      end: 0x9000,
    });
  });
});
