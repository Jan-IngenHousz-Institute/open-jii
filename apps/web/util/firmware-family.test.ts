import { createFirmwareRelease } from "@/test/factories";
import { describe, expect, it } from "vitest";

import {
  FLASHABLE_RELEASE,
  defaultRelease,
  flashChoice,
  hasManagedFirmware,
  isBenchFlashFamily,
  isFlashableAmbitRelease,
  isFlashableAmbyteRelease,
  isFlashableMiniparRelease,
  isSameFirmwareVersion,
  latestSeenFirmware,
  newerFirmwareVersion,
} from "./firmware-family";

describe("hasManagedFirmware", () => {
  it("accepts the families JII builds firmware for", () => {
    expect(hasManagedFirmware("ambyte")).toBe(true);
    expect(hasManagedFirmware("ambit")).toBe(true);
    expect(hasManagedFirmware("minipar")).toBe(true);
  });

  it("rejects families with no JII firmware line", () => {
    expect(hasManagedFirmware("mobile")).toBe(false);
    expect(hasManagedFirmware("generic")).toBe(false);
    expect(hasManagedFirmware("multispeq")).toBe(false);
  });
});

describe("isBenchFlashFamily", () => {
  it("holds only the families switched on for a bench flash", () => {
    expect(isBenchFlashFamily("ambit")).toBe(true);
    expect(isBenchFlashFamily("ambyte")).toBe(true);
    expect(isBenchFlashFamily("minipar")).toBe(true);
    expect(isBenchFlashFamily("multispeq")).toBe(false);
  });

  it("reads each switched-on family's releases with its own rule", () => {
    expect(FLASHABLE_RELEASE.minipar).toBe(isFlashableMiniparRelease);
    expect(FLASHABLE_RELEASE.ambit).toBe(isFlashableAmbitRelease);
    expect(FLASHABLE_RELEASE.ambyte).toBe(isFlashableAmbyteRelease);
  });
});

describe("isSameFirmwareVersion", () => {
  it("matches a device-reported version against the release tag despite the v prefix", () => {
    expect(isSameFirmwareVersion("1.3.0", "v1.3.0")).toBe(true);
    expect(isSameFirmwareVersion("v1.3.0", "v1.3.0")).toBe(true);
    expect(isSameFirmwareVersion("1.3.0", "1.3.0")).toBe(true);
  });

  it("keeps a dirty or in-between build distinct from the release", () => {
    expect(isSameFirmwareVersion("1.3.0-2-gabc123", "v1.3.0")).toBe(false);
    expect(isSameFirmwareVersion("1.2.0", "v1.3.0")).toBe(false);
  });
});

describe("latestSeenFirmware", () => {
  it("goes by when a version was seen, not by its number", () => {
    const newer = { version: "1.4.0", at: "2026-12-01T10:00:00.000Z" };
    const older = { version: "1.5.0", at: "2026-11-30T10:00:00.000Z" };

    expect(latestSeenFirmware([newer, older])).toBe(newer);
    expect(latestSeenFirmware([older, newer])).toBe(newer);
  });

  it("knows nothing without a sighting", () => {
    expect(latestSeenFirmware([])).toBeNull();
  });
});

describe("isFlashableAmbyteRelease", () => {
  const assets = (...names: string[]) =>
    names.map((name) => ({
      name,
      sizeBytes: 1024,
      downloadUrl: `https://github.com/org/ambyte/releases/download/v2.9.0/${name}`,
    }));

  it("takes a version-tagged release that carries the flash bundle", () => {
    expect(
      isFlashableAmbyteRelease(
        createFirmwareRelease({
          version: "v2.9.0",
          assets: assets("firmware.bin", "ambyte-iot-v2.9.0.zip"),
        }),
      ),
    ).toBe(true);
  });

  it("leaves out schedule releases and releases without the bundle", () => {
    expect(
      isFlashableAmbyteRelease(
        createFirmwareRelease({ version: "schedule-v1.2.0", assets: assets("default.yaml") }),
      ),
    ).toBe(false);
    expect(
      isFlashableAmbyteRelease(
        createFirmwareRelease({ version: "v2.9.0", assets: assets("firmware.bin") }),
      ),
    ).toBe(false);
  });
});

describe("isFlashableAmbitRelease", () => {
  const assets = (...names: string[]) =>
    names.map((name) => ({
      name,
      sizeBytes: 1024,
      downloadUrl: `https://github.com/org/ambit/releases/download/v1.4.0/${name}`,
    }));
  const AMBIT_ASSETS = assets(
    "manifest.json",
    "bootloader.bin",
    "partitions.bin",
    "boot_app0.bin",
    "ambit-fw-v1.4.0.bin",
  );

  it("takes a version-tagged release with its manifest and four images", () => {
    expect(isFlashableAmbitRelease(createFirmwareRelease({ assets: AMBIT_ASSETS }))).toBe(true);
    expect(
      isFlashableAmbitRelease(
        createFirmwareRelease({ version: "v1.4.0-rc.3", assets: AMBIT_ASSETS }),
      ),
    ).toBe(true);
  });

  it("leaves out a release whose tag is not a version number", () => {
    expect(
      isFlashableAmbitRelease(
        createFirmwareRelease({ version: "calibratron-2", assets: AMBIT_ASSETS }),
      ),
    ).toBe(false);
  });

  it("leaves out a release missing its manifest or an image", () => {
    expect(
      isFlashableAmbitRelease(
        createFirmwareRelease({
          assets: assets(
            "bootloader.bin",
            "partitions.bin",
            "boot_app0.bin",
            "ambit-fw-v1.4.0.bin",
          ),
        }),
      ),
    ).toBe(false);
    expect(
      isFlashableAmbitRelease(
        createFirmwareRelease({
          assets: assets("manifest.json", "bootloader.bin", "partitions.bin", "boot_app0.bin"),
        }),
      ),
    ).toBe(false);
  });
});

describe("isFlashableMiniparRelease", () => {
  const release = (...names: string[]) =>
    createFirmwareRelease({
      version: "v1.7.1",
      assets: names.map((name) => ({
        name,
        sizeBytes: 1024,
        downloadUrl: `https://example.org/${name}`,
      })),
    });
  const shared = ["manifest.json", "bootloader.bin", "partitions.bin", "boot_app0.bin"];

  it("takes the assets MiniPAR v1.7.1 published, and no other family's image", () => {
    expect(isFlashableMiniparRelease(release(...shared, "minipar-fw-v1.7.1.bin"))).toBe(true);
    expect(isFlashableMiniparRelease(release(...shared, "ambit-fw-v1.7.1.bin"))).toBe(false);
    expect(isFlashableMiniparRelease(release("minipar-fw-v1.7.1.bin"))).toBe(false);
  });
});

describe("flashChoice", () => {
  it("offers a newer release, or any release when the running version is unknown", () => {
    expect(flashChoice("ambit", "v1.4.0", "1.3.2")).toBe("update");
    expect(flashChoice("ambit", "v1.4.0", null)).toBe("update");
  });

  it("calls the running version, or its release candidate, a reflash", () => {
    expect(flashChoice("ambit", "v1.4.0", "1.4.0")).toBe("reflash");
    expect(flashChoice("ambit", "v1.4.0-rc.3", "v1.4.0")).toBe("reflash");
    expect(flashChoice("ambit", "v1.4.0-rc.3", "1.4.0-rc.3")).toBe("reflash");
  });

  it("offers the release to a unit on a developer build of the same numbers", () => {
    expect(flashChoice("ambit", "v1.4.0", "1.4.0-2-gabc123-dirty")).toBe("update");
    expect(flashChoice("ambyte", "v1.4.0", "1.4.0-rc.3")).toBe("update");
  });

  it("refuses a release older than the running one, unless its image declares what it stores", () => {
    expect(flashChoice("ambit", "v1.3.0", "1.4.0")).toBe("older");
    expect(flashChoice("minipar", "v1.3.0", "1.4.0")).toBe("older");
    expect(flashChoice("ambyte", "v1.3.0", "1.4.0")).toBe("fallback");
  });
});

describe("defaultRelease", () => {
  const releases = [
    createFirmwareRelease({ version: "v1.5.0-rc.1", prerelease: true }),
    createFirmwareRelease({ version: "v1.4.0" }),
    createFirmwareRelease({ version: "v1.3.0" }),
  ];

  it("picks the newest stable release where no unit's firmware is known", () => {
    expect(defaultRelease("ambit", releases, null)?.version).toBe("v1.4.0");
  });

  it("picks only a release that updates what the unit runs", () => {
    expect(defaultRelease("ambit", releases, "1.3.0")?.version).toBe("v1.4.0");
    expect(defaultRelease("ambit", releases, "1.4.0")).toBeUndefined();
    expect(defaultRelease("ambyte", releases, "1.6.0")).toBeUndefined();
  });
});

describe("newerFirmwareVersion", () => {
  it("takes the newer of two versions and either one when the other is unknown", () => {
    expect(newerFirmwareVersion("1.3.0", "v1.4.0")).toBe("v1.4.0");
    expect(newerFirmwareVersion("1.4.1", "1.4.0")).toBe("1.4.1");
    expect(newerFirmwareVersion(null, "1.4.0")).toBe("1.4.0");
    expect(newerFirmwareVersion(null, null)).toBeNull();
  });
});
