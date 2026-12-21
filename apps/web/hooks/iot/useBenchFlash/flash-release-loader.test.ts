import { stubBlobReading } from "@/test/blob-reading";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { FlashReleaseLoader } from "./flash-release-loader";

const bytes = (...values: number[]) => new Uint8Array(values);

function octetStream(data: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

async function sha256(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function serveAssets(assets: Record<string, Uint8Array>) {
  return server.mount(contract.iot.downloadIotFirmwareAsset, {
    // The client reads a body as a File only when it sees a length or a file name; the backend
    // sends both, and its CORS setup exposes Content-Disposition.
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: (call: SpyCall) => {
      const name = String(call.params.asset);
      return octetStream(assets[name] ?? new Uint8Array());
    },
  });
}

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

describe("FlashReleaseLoader.fromUploads", () => {
  it("takes only the offsets the family writes", async () => {
    const images = await FlashReleaseLoader.fromUploads("minipar", {
      0x0: new File([bytes(1, 2, 3, 4)], "bootloader.bin"),
      0x9000: new File([bytes(9, 9, 9, 9)], "nvs.bin"),
      0x10000: new File([bytes(5, 6, 7, 8)], "firmware.bin"),
    });

    expect(images.map((image) => [image.name, image.offset])).toEqual([
      ["bootloader.bin", 0x0],
      ["firmware.bin", 0x10000],
    ]);
    expect(images[1]?.data).toEqual(bytes(5, 6, 7, 8));
  });

  it("takes an Ambyte's settings image as an optional region", async () => {
    const images = await FlashReleaseLoader.fromUploads("ambyte", {
      0x9000: new File([bytes(1, 1, 1, 1)], "settings.bin"),
    });

    expect(images.map((image) => image.offset)).toEqual([0x9000]);
  });
});

describe("FlashReleaseLoader.fromAmbitRelease", () => {
  const bootloader = bytes(0xe9, 0, 0, 0);
  const app = bytes(0xe9, 1, 2, 3);

  async function manifest(appDigest?: string) {
    return strToU8(
      JSON.stringify({
        flash: [
          { file: "bootloader.bin", offset: "0x0", sha256: await sha256(bootloader) },
          { file: "app.bin", offset: "0x10000", sha256: appDigest ?? (await sha256(app)) },
        ],
      }),
    );
  }

  it("downloads each file the manifest lists through the pass-through", async () => {
    const spy = serveAssets({
      "manifest.json": await manifest(),
      "bootloader.bin": bootloader,
      "app.bin": app,
    });

    const images = await FlashReleaseLoader.fromAmbitRelease("v1.4.0");

    expect(images.map((image) => [image.name, image.offset])).toEqual([
      ["bootloader.bin", 0x0],
      ["app.bin", 0x10000],
    ]);
    expect(images[1]?.data).toEqual(app);
    expect(spy.calls.map((call) => call.params.asset)).toEqual([
      "manifest.json",
      "bootloader.bin",
      "app.bin",
    ]);
    expect(spy.params).toMatchObject({ family: "ambit", version: "v1.4.0" });
  });

  it("refuses a file whose digest differs from the manifest", async () => {
    serveAssets({
      "manifest.json": await manifest("0".repeat(64)),
      "bootloader.bin": bootloader,
      "app.bin": app,
    });

    await expect(FlashReleaseLoader.fromAmbitRelease("v1.4.0")).rejects.toThrow(
      "app.bin does not match the SHA-256 in manifest.json",
    );
  });
});

describe("FlashReleaseLoader.fromAmbyteRelease", () => {
  const flasherArgs = {
    flash_settings: { flash_mode: "dio", flash_freq: "80m", flash_size: "keep" },
    flash_files: {
      "0x20000": "ambyte-iot.bin",
      "0x0": "bootloader/bootloader.bin",
    },
  };

  function bundle(files: Record<string, Uint8Array>) {
    return zipSync({ "flasher_args.json": strToU8(JSON.stringify(flasherArgs)), ...files });
  }

  it("reads the images flasher_args.json lists from the release zip", async () => {
    serveAssets({
      "ambyte-iot-v2.25.1.zip": bundle({
        "ambyte-iot.bin": bytes(0xe9, 2, 2, 2),
        "bootloader/bootloader.bin": bytes(0xe9, 1, 1, 1),
      }),
    });

    const images = await FlashReleaseLoader.fromAmbyteRelease("v2.25.1", [
      "ambyte-iot-v2.25.1.zip",
    ]);

    expect(images.map((image) => [image.name, image.offset])).toEqual([
      ["bootloader/bootloader.bin", 0x0],
      ["ambyte-iot.bin", 0x20000],
    ]);
    expect(images[1]?.data).toEqual(bytes(0xe9, 2, 2, 2));
  });

  it("refuses a release with no bundle", async () => {
    await expect(
      FlashReleaseLoader.fromAmbyteRelease("v2.25.1", ["checksums.txt"]),
    ).rejects.toThrow("v2.25.1 has no ambyte-iot-v*.zip asset");
  });

  it("refuses a bundle that lacks a listed image", async () => {
    serveAssets({
      "ambyte-iot-v2.25.1.zip": bundle({ "ambyte-iot.bin": bytes(0xe9, 2, 2, 2) }),
    });

    await expect(
      FlashReleaseLoader.fromAmbyteRelease("v2.25.1", ["ambyte-iot-v2.25.1.zip"]),
    ).rejects.toThrow("lists bootloader/bootloader.bin, which ambyte-iot-v2.25.1.zip lacks");
  });
});
