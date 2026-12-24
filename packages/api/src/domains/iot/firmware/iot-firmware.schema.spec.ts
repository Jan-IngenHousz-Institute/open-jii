import { describe, expect, it } from "vitest";

import {
  zFirmwareAssetPathParam,
  zFirmwareFamily,
  zFirmwareRelease,
} from "./iot-firmware.schema.ts";

describe("zFirmwareFamily", () => {
  it("covers only the families JII builds firmware for", () => {
    expect(zFirmwareFamily.options).toEqual(["ambyte", "minipar", "ambit"]);
  });

  it("rejects families with no JII firmware line", () => {
    expect(zFirmwareFamily.safeParse("mobile").success).toBe(false);
    expect(zFirmwareFamily.safeParse("generic").success).toBe(false);
    expect(zFirmwareFamily.safeParse("multispeq").success).toBe(false);
  });
});

describe("zFirmwareRelease", () => {
  it("accepts a published release with assets", () => {
    expect(
      zFirmwareRelease.safeParse({
        version: "v1.3.0",
        name: "Spring release",
        publishedAt: new Date().toISOString(),
        prerelease: false,
        latest: true,
        notesHtml: "<ul><li>fixes</li></ul>",
        releaseUrl: "https://github.com/org/repo/releases/tag/v1.3.0",
        assets: [
          {
            name: "firmware.bin",
            sizeBytes: 1024,
            downloadUrl: "https://github.com/org/repo/releases/download/v1.3.0/firmware.bin",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("allows an unnamed release with no notes and no assets", () => {
    expect(
      zFirmwareRelease.safeParse({
        version: "v1.3.1",
        name: null,
        publishedAt: new Date().toISOString(),
        prerelease: true,
        latest: false,
        notesHtml: null,
        releaseUrl: "https://github.com/org/repo/releases/tag/v1.3.1",
        assets: [],
      }).success,
    ).toBe(true);
  });
});

describe("zFirmwareAssetPathParam", () => {
  const parse = (version: string, asset: string) =>
    zFirmwareAssetPathParam.safeParse({ family: "ambit", version, asset }).success;

  it("accepts a release tag and an asset name as GitHub writes them", () => {
    expect(parse("v1.4.0-rc.3", "ambit-fw-v1.4.0.bin")).toBe(true);
    expect(parse("v1.4.0", "boot_app0.bin")).toBe(true);
  });

  it("refuses anything that could leave the release's path", () => {
    expect(parse("v1.4.0", "../secrets")).toBe(false);
    expect(parse("..", "manifest.json")).toBe(false);
    expect(parse("v1.4.0/..", "manifest.json")).toBe(false);
    expect(parse("v1.4.0", "manifest.json?token=1")).toBe(false);
    expect(parse("v1.4.0", ".hidden")).toBe(false);
  });

  it("refuses a family with no JII firmware line", () => {
    expect(
      zFirmwareAssetPathParam.safeParse({
        family: "multispeq",
        version: "v1.0.0",
        asset: "firmware.bin",
      }).success,
    ).toBe(false);
  });
});
