import { CheckedRelease } from "@/hooks/iot/useBenchFlash/checked-release";
import type { BenchFlashRelease } from "@/hooks/iot/useBenchFlash/checked-release";
import type { UnitStorage } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { zipSync } from "fflate";

import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { AMBYTE_FLASHER_ARGS, AmbyteFlashBundle, FlashManifest } from "@repo/iot";

type Bytes = Uint8Array<ArrayBuffer>;

/** The two 404s the releases route answers: no repository is set, or GitHub could not be read. */
export function releasesNotFound(code: "NOT_FOUND" | "GITHUB_RELEASES_FAILED") {
  return {
    status: 404,
    body: { defined: false, code: "NOT_FOUND", status: 404, message: code, data: { code } },
  };
}

/** A release's images by file name, tiny but at their family's real offsets. */
export type ReleaseImages = Record<string, { offset: string; data: Bytes }>;

export const PARTITION_TABLE = new Uint8Array([0xaa, 0x50, 0x01, 0x02]);

/** The four images a MiniPAR or an Ambit release lists. */
export function manifestImages(app: string): ReleaseImages {
  return {
    "bootloader.bin": { offset: "0x0", data: new Uint8Array([0xe9, 0x03, 0x02, 0x1f]) },
    "partitions.bin": { offset: "0x8000", data: PARTITION_TABLE },
    "boot_app0.bin": { offset: "0xe000", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
    [app]: { offset: "0x10000", data: new Uint8Array([0xe9, 0x04, 0x02, 0x20]) },
  };
}

/** The firmware's own bundle layout around an application image. */
export function ambyteImages(app: Bytes): ReleaseImages {
  return {
    "bootloader/bootloader.bin": { offset: "0x0", data: new Uint8Array([0xe9, 0x03, 0x02, 0x1f]) },
    "partition_table/partition-table.bin": { offset: "0x8000", data: PARTITION_TABLE },
    "ota_data_initial.bin": { offset: "0xf000", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
    "ambyte-iot.bin": { offset: "0x20000", data: app },
  };
}

async function sha256(data: Bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The `manifest.json` that lists these images with their real SHA-256. */
export async function manifestJson(images: ReleaseImages, version: string) {
  const flash = await Promise.all(
    Object.entries(images).map(async ([file, { offset, data }]) => ({
      file,
      offset,
      size: data.length,
      sha256: await sha256(data),
    })),
  );
  return { version, chip: "esp32c3", flash };
}

const flasherArgs = (images: ReleaseImages) => ({
  flash_files: Object.fromEntries(
    Object.entries(images).map(([file, { offset }]) => [offset, file]),
  ),
});

/** The zip an Ambyte release publishes. */
export function ambyteBundle(images: ReleaseImages): Uint8Array {
  return zipSync({
    [AMBYTE_FLASHER_ARGS]: new TextEncoder().encode(JSON.stringify(flasherArgs(images))),
    ...Object.fromEntries(Object.entries(images).map(([file, { data }]) => [file, data])),
  });
}

/** `served` is what a download answers with, when it differs from what the manifest lists. */
async function releaseOf(
  family: BenchFlashFamily,
  images: ReleaseImages,
  version: string,
  served: ReleaseImages = images,
): Promise<BenchFlashRelease> {
  const manifest =
    family === "ambyte"
      ? AmbyteFlashBundle.parse(flasherArgs(images), version)
      : FlashManifest.parse(await manifestJson(images, version));

  return {
    tag: `v${version}`,
    manifest,
    download: (file) => {
      const image = new Map(Object.entries(served)).get(file);
      return image === undefined ? Promise.reject(new Error("404")) : Promise.resolve(image.data);
    },
  };
}

interface CheckedImages {
  family: BenchFlashFamily;
  images: ReleaseImages;
  version: string;
  served?: ReleaseImages;
  unit?: UnitStorage;
  unfinished?: FlashWritten | null;
}

export async function checkImages({
  family,
  images,
  version,
  served,
  unit = { kind: "declared", formats: null },
  unfinished = null,
}: CheckedImages) {
  const release = await releaseOf(family, images, version, served);
  return CheckedRelease.check(family, release, unit, unfinished);
}

/** The one way to a release a session writes, for a test whose images pass. */
export async function checkedRelease(checked: CheckedImages): Promise<CheckedRelease> {
  const result = await checkImages(checked);
  if (result.outcome === "refused") {
    throw new Error(`The test's own release was refused: ${result.failure.code}`);
  }
  return result.release;
}
