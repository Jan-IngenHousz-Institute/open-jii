import { orpcClient } from "@/lib/orpc";
import { unzipSync } from "fflate";

import type { FlashFamily, FlashImage } from "@repo/iot";
import { FLASH_FAMILY_SPECS, ReleaseManifest } from "@repo/iot";

const AMBIT_MANIFEST = "manifest.json";
const AMBYTE_MANIFEST = "flasher_args.json";
const isAmbyteBundle = (name: string) => name.startsWith("ambyte-iot-v") && name.endsWith(".zip");

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Uploaded images keyed by the offset they go to, for a family with no published release. */
export type UploadedImages = Partial<Record<number, File>>;

/**
 * Turns a release into the images a plan takes: uploaded files for a MiniPAR, a GitHub release
 * through the platform's pass-through for an Ambit or an Ambyte.
 */
export class FlashReleaseLoader {
  static async fromUploads(family: FlashFamily, uploads: UploadedImages): Promise<FlashImage[]> {
    const { regions, optionalRegions } = FLASH_FAMILY_SPECS[family];
    const images: FlashImage[] = [];

    for (const region of [...regions, ...optionalRegions]) {
      const file = uploads[region.offset];
      if (file) {
        images.push({
          name: file.name,
          offset: region.offset,
          data: new Uint8Array(await file.arrayBuffer()),
        });
      }
    }

    return images;
  }

  /** Every Ambit file is checked against the SHA-256 its own manifest lists. */
  static async fromAmbitRelease(version: string): Promise<FlashImage[]> {
    const manifestFile = await FlashReleaseLoader.download("ambit", version, AMBIT_MANIFEST);
    const manifest = ReleaseManifest.fromAmbit(JSON.parse(await manifestFile.text()));
    const images: FlashImage[] = [];

    for (const file of manifest.files) {
      const data = new Uint8Array(
        await (await FlashReleaseLoader.download("ambit", version, file.path)).arrayBuffer(),
      );
      const digest = hex(await crypto.subtle.digest("SHA-256", data));
      if (file.sha256 !== undefined && digest !== file.sha256) {
        throw new Error(`${file.path} does not match the SHA-256 in ${AMBIT_MANIFEST}`);
      }

      images.push({ name: file.path, offset: file.offset, data });
    }

    return images;
  }

  static async fromAmbyteRelease(version: string, assetNames: string[]): Promise<FlashImage[]> {
    const bundleName = assetNames.find(isAmbyteBundle);
    if (bundleName === undefined) {
      throw new Error(`${version} has no ambyte-iot-v*.zip asset`);
    }

    const bundle = await FlashReleaseLoader.download("ambyte", version, bundleName);
    const entries = unzipSync(new Uint8Array(await bundle.arrayBuffer()));
    if (!(AMBYTE_MANIFEST in entries)) {
      throw new Error(`${bundleName} has no ${AMBYTE_MANIFEST}`);
    }

    const manifest = ReleaseManifest.fromAmbyte(
      JSON.parse(new TextDecoder().decode(entries[AMBYTE_MANIFEST])),
    );

    return manifest.files.map((file) => {
      if (!(file.path in entries)) {
        throw new Error(`${AMBYTE_MANIFEST} lists ${file.path}, which ${bundleName} lacks`);
      }

      return { name: file.path, offset: file.offset, data: entries[file.path] };
    });
  }

  private static download(family: "ambit" | "ambyte", version: string, asset: string) {
    return orpcClient.iot.downloadIotFirmwareAsset({ family, version, asset });
  }
}
