import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";

import { ImageSigner } from "../../test/image-signer.ts";
import { FIRST_MANIFEST, manifestBytes } from "../../test/storage-manifest-bytes.ts";
import { AppImage } from "./app-image.ts";
import { buildExampleImage } from "./example-image.ts";
import { ImageCheck, PRODUCTION_KEY_DIGEST } from "./image-check.ts";
import { SECTOR_BYTES } from "./signature-sector.ts";
import { StorageManifest } from "./storage-manifest.ts";

const signer = new ImageSigner();
const signedImage = signer.sign(buildExampleImage("2.25.0", FIRST_MANIFEST));

const orderFor = (bytes: Buffer, version = "v2.25.0") => ({
  version,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  url: "https://127.0.0.1/firmware.bin",
});

const refusalOn = (runningVersion: string, bytes: Buffer, keyDigest = signer.keyDigest) =>
  new ImageCheck({ version: runningVersion, manifest: StorageManifest.FIRST }, keyDigest).refusalOf(
    new AppImage(bytes),
    orderFor(bytes),
  );

const withByte = (bytes: Buffer, offset: number, value: number): Buffer => {
  const changed = Buffer.from(bytes);
  changed[offset] = value;
  return changed;
};

/** The sector's checksum is made right again, so only the signature itself is wrong. */
const withSignatureOf = (bytes: Buffer, other: Buffer): Buffer => {
  const changed = Buffer.from(bytes);
  const sector = changed.subarray(-SECTOR_BYTES);
  other.subarray(-SECTOR_BYTES).copy(sector, 812, 812, 1196);
  sector.writeUInt32LE(crc32(sector.subarray(0, 1196)), 1196);
  return changed;
};

describe("ImageCheck on a unit that checks signatures", () => {
  it("takes an image its own key signed", () => {
    expect(refusalOn("2.24.0", signedImage)).toBeUndefined();
    expect(refusalOn("2.12.0", signedImage)).toBeUndefined();
  });

  it.each([
    ["an unsigned image", buildExampleImage("2.25.0", FIRST_MANIFEST)],
    ["a truncated signature", signedImage.subarray(0, -1)],
    ["a byte changed in the padding after signing", withByte(signedImage, 4200, 0)],
    [
      "a byte changed in the signature",
      withByte(signedImage, 8192 + 900, signedImage.readUInt8(8192 + 900) ^ 0xff),
    ],
    [
      "the signature of another image by the same key",
      withSignatureOf(signedImage, signer.sign(buildExampleImage("2.26.0", FIRST_MANIFEST))),
    ],
    ["another block version", withByte(signedImage, 8192 + 1, 3)],
  ])("refuses %s", (_name, bytes) => {
    expect(refusalOn("2.24.0", bytes)).toBe("signature_invalid");
  });

  it("refuses an image another key signed", () => {
    expect(refusalOn("2.24.0", signedImage, PRODUCTION_KEY_DIGEST)).toBe("signature_invalid");
  });

  it.each([
    ["no manifest", undefined, "candidate_manifest_invalid"],
    ["a writer the old image cannot read", manifestBytes(6, 2, 1), "fallback_cannot_read_written"],
    ["no reader for the stored format", manifestBytes(4, 2, 1), "candidate_cannot_read_present"],
    ["a fallback of another format", manifestBytes(2, 1, 2), "qualified_fallback_mismatch"],
  ])("refuses a signed image with %s", (_name, manifest, refusal) => {
    expect(refusalOn("2.24.0", signer.sign(buildExampleImage("2.25.0", manifest)))).toBe(refusal);
  });
});

describe("ImageCheck on a unit from before the first signed release", () => {
  it("takes a signed and an unsigned image alike", () => {
    expect(refusalOn("2.11.0", signedImage, PRODUCTION_KEY_DIGEST)).toBeUndefined();
    expect(refusalOn("2.11.0", buildExampleImage("2.25.0"))).toBeUndefined();
  });

  it("refuses an image whose own checksum does not hold", () => {
    expect(refusalOn("2.11.0", withByte(buildExampleImage("2.25.0"), 1000, 7))).toMatch(
      /^not_an_image: URL served non-firmware/,
    );
  });
});

describe("ImageCheck on any unit", () => {
  const check = new ImageCheck(
    { version: "1.2.0", manifest: StorageManifest.FIRST },
    PRODUCTION_KEY_DIGEST,
  );
  const bytes = buildExampleImage("1.3.0");

  it("names both versions when the image holds another one, before it reads the digest", () => {
    const order = { ...orderFor(bytes, "v1.4.0"), sha256: "0".repeat(64) };

    expect(check.refusalOf(new AppImage(bytes), order)).toBe("image is 1.3.0, job expects v1.4.0");
  });

  it("refuses an image with another digest", () => {
    const order = { ...orderFor(bytes, "v1.3.0"), sha256: "0".repeat(64) };

    expect(check.refusalOf(new AppImage(bytes), order)).toBe(
      "sha256 mismatch: downloaded image is not the released one",
    );
  });

  it("reads a digest in either case", () => {
    const order = orderFor(bytes, "v1.3.0");
    const shouted = { ...order, sha256: order.sha256.toUpperCase() };

    expect(check.refusalOf(new AppImage(bytes), shouted)).toBeUndefined();
  });

  it("fails on a web page as ESP-IDF does when it finds no descriptor", () => {
    const page = Buffer.from("<html></html>".repeat(100));

    expect(check.refusalOf(new AppImage(page), orderFor(page))).toBe("ESP_FAIL");
  });

  it("refuses an image for another chip", () => {
    const other = withByte(bytes, 12, 5);

    expect(check.refusalOf(new AppImage(other), orderFor(other, "v1.3.0"))).toMatch(
      /^not_an_image/,
    );
  });
});
