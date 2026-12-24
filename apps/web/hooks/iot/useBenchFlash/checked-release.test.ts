import { ambyteImages, checkImages, manifestImages } from "@/test/bench-release";
import type { ReleaseImages } from "@/test/bench-release";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { zReportedDeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type * as IotModule from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { AppImageFacts } from "@repo/iot/flash/testing/signed-app-image";

import type { ReleaseCheck } from "./checked-release";
import type { UnitStorage } from "./web-serial-access";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

const VERSION = "2.26.0";
const BLANK: UnitStorage = { kind: "blank" };
const NO_ANSWER: UnitStorage = { kind: "unknown" };
const SAME_RELEASE: FlashWritten = { tag: `v${VERSION}`, version: VERSION };
/** A release candidate that ships the image of the release under test. */
const OTHER_RELEASE: FlashWritten = { tag: `v${VERSION}-rc.3`, version: VERSION };
const DECLARES_NONE: UnitStorage = { kind: "declared", formats: null };
const DECLARES_FIRST: UnitStorage = {
  kind: "declared",
  formats: { readable: [1], written: 1, fallback: 1 },
};

let signer: AppImageSigner;

beforeAll(async () => {
  signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);
});

/** The refusal, checked against the contract the finish route enforces. */
function refusalOf(check: ReleaseCheck) {
  return check.outcome === "refused" ? zReportedDeviceActionFailure.parse(check.failure) : null;
}

const signedApp = async (facts: Partial<AppImageFacts> = {}) =>
  signer.sign(await buildAppImage({ version: VERSION, ...facts }));

const checkApp = (
  app: Uint8Array<ArrayBuffer>,
  unit: UnitStorage = BLANK,
  unfinished: FlashWritten | null = null,
) =>
  checkImages({ family: "ambyte", images: ambyteImages(app), version: VERSION, unit, unfinished });

describe("CheckedRelease.check for an Ambyte", () => {
  it("passes a release a trusted key signed, for a blank unit and for one that declares no storage", async () => {
    const app = await signedApp();

    const blank = await checkApp(app);
    const undeclared = await checkApp(app, DECLARES_NONE);

    expect(blank).toMatchObject({
      outcome: "passed",
      release: { tag: "v2.26.0", version: VERSION },
    });
    expect(undeclared.outcome).toBe("passed");
  });

  it("refuses a release nobody signed and one another key signed, each with its own reason", async () => {
    const other = await AppImageSigner.create();
    const unsigned = await buildAppImage({ version: VERSION });

    expect(refusalOf(await checkApp(unsigned))).toEqual({
      step: "check_release",
      code: "RELEASE_NOT_SIGNED",
      values: { version: VERSION },
    });
    expect(refusalOf(await checkApp(await other.sign(unsigned)))).toEqual({
      step: "check_release",
      code: "RELEASE_SIGNED_BY_OTHER_KEY",
      values: { version: VERSION },
    });
  });

  it("refuses a byte changed in the image, and one changed in the signature", async () => {
    const flipped = async (fromEnd: number) => {
      const app = await signedApp();
      app[app.length - fromEnd] ^= 0x01;
      return app;
    };

    expect(refusalOf(await checkApp(await flipped(4096 + 3000)))).toEqual({
      step: "check_release",
      code: "RELEASE_IMAGE_DAMAGED",
      values: { version: VERSION },
    });
    expect(refusalOf(await checkApp(await flipped(4096 - 900)))).toEqual({
      step: "check_release",
      code: "RELEASE_SIGNATURE_INVALID",
      values: { version: VERSION },
    });
  });

  it("refuses a signed image for another chip, or of another version than its release", async () => {
    expect(refusalOf(await checkApp(await signedApp({ chipId: 5 })))).toEqual({
      step: "check_release",
      code: "RELEASE_CHIP_MISMATCH",
      values: { version: VERSION, expected: "ESP32-S3", reported: "ESP32-C3" },
    });
    expect(refusalOf(await checkApp(await signedApp({ version: "2.26.0-3-gabc" })))).toEqual({
      step: "check_release",
      code: "RELEASE_VERSION_MISMATCH",
      values: { version: VERSION, reported: "2.26.0-3-gabc" },
    });
  });

  it("refuses a release whose storage the unit's measurements would not survive", async () => {
    const app = await signedApp({ storage: { readable: [1, 2], written: 2, fallback: 1 } });
    const refusal = {
      step: "check_storage",
      code: "RELEASE_STORAGE_MISMATCH",
      values: { version: VERSION, releaseFormat: 2, releaseFallback: 1, unitFormat: 1 },
    };

    expect(refusalOf(await checkApp(app, DECLARES_FIRST))).toEqual(refusal);
    expect(refusalOf(await checkApp(app, DECLARES_NONE))).toEqual(refusal);
  });

  it("refuses even a release on the first format for a unit that did not answer", async () => {
    expect(refusalOf(await checkApp(await signedApp(), NO_ANSWER))).toEqual({
      step: "check_storage",
      code: "UNIT_STORAGE_UNKNOWN",
      values: { version: VERSION },
    });
  });

  it.each([NO_ANSWER, BLANK])(
    "passes the release whose write failed part way for a unit that is $kind, not as one for a blank unit",
    async (unit) => {
      const app = await signedApp({ storage: { readable: [2], written: 2, fallback: 2 } });

      expect(await checkApp(app, unit, SAME_RELEASE)).toMatchObject({
        outcome: "passed",
        release: { isForBlankUnit: false },
      });
    },
  );

  it("names the release whose write failed part way when another one is refused, by its tag", async () => {
    expect(refusalOf(await checkApp(await signedApp(), NO_ANSWER, OTHER_RELEASE))).toEqual({
      step: "check_storage",
      code: "UNIT_WRITE_UNFINISHED",
      values: { version: VERSION, unfinished: OTHER_RELEASE.tag },
    });
  });

  it("compares a unit that answered again, and still wants a signature on the release written again", async () => {
    const secondFormat = await signedApp({ storage: { readable: [2], written: 2, fallback: 2 } });
    const unsigned = await buildAppImage({ version: VERSION });

    expect(refusalOf(await checkApp(secondFormat, DECLARES_FIRST, SAME_RELEASE))).toMatchObject({
      code: "RELEASE_STORAGE_MISMATCH",
    });
    expect(refusalOf(await checkApp(unsigned, NO_ANSWER, SAME_RELEASE))).toMatchObject({
      code: "RELEASE_NOT_SIGNED",
    });
  });

  it("leaves the storage of a blank unit out, and still refuses a release that declares none", async () => {
    const secondFormat = await signedApp({ storage: { readable: [2], written: 2, fallback: 2 } });

    expect((await checkApp(secondFormat)).outcome).toBe("passed");
    expect(refusalOf(await checkApp(await signedApp({ storage: null })))).toEqual({
      step: "check_storage",
      code: "RELEASE_STORAGE_UNDECLARED",
      values: { version: VERSION },
    });
  });
});

describe.each([
  { family: "ambit", app: "ambit-fw-v1.4.0.bin" },
  { family: "minipar", app: "minipar-fw-v1.4.0.bin" },
] as const)("CheckedRelease.check for a release with a manifest ($family)", ({ family, app }) => {
  const images = manifestImages(app);
  const check = (served?: ReleaseImages, listed = images) =>
    checkImages({ family, images: listed, version: "1.4.0", served });

  it("passes the manifest's four images, which nobody signs", async () => {
    expect(await check()).toMatchObject({ outcome: "passed", release: { version: "1.4.0" } });
  });

  it("refuses an image whose digest differs from the manifest", async () => {
    const changed = { ...images, [app]: { offset: "0x10000", data: new Uint8Array([0xe9]) } };

    expect(refusalOf(await check(changed))).toEqual({
      step: "download",
      code: "IMAGE_DIGEST_MISMATCH",
      values: { file: app },
    });
  });

  it("refuses a release that lacks an image its manifest lists", async () => {
    const { "boot_app0.bin": _left, ...rest } = images;

    expect(refusalOf(await check(rest))).toEqual({
      step: "download",
      code: "RELEASE_DOWNLOAD_FAILED",
      values: { file: "boot_app0.bin" },
    });
  });

  it("refuses a list of images that leaves one out, and one that names an image twice", async () => {
    const { "boot_app0.bin": _left, ...lacking } = images;
    const twice = { ...images, "bootloader-again.bin": images["bootloader.bin"] };
    const refusal = { step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} };

    expect(refusalOf(await check(lacking, lacking))).toEqual(refusal);
    expect(refusalOf(await check(twice, twice))).toEqual(refusal);
  });

  it("refuses a release that would write the settings partition", async () => {
    const nvs = { ...images, "nvs.bin": { offset: "0x9000", data: new Uint8Array(16) } };
    const table = {
      ...images,
      "partitions.bin": { offset: "0x8000", data: new Uint8Array(0x1001).fill(0xaa) },
    };
    const refusal = { step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} };

    expect(refusalOf(await check(nvs, nvs))).toEqual(refusal);
    expect(refusalOf(await check(table, table))).toEqual(refusal);
  });
});
