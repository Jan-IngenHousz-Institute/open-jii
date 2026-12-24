import { beforeAll, describe, expect, it } from "vitest";

import type { AmbyteStorage } from "../driver/ambyte/interface.ts";
import {
  AMBYTE_RELEASE_KEY_DIGESTS,
  AmbyteAppImage,
  AmbyteImageRefusedError,
} from "./ambyte-app-image.ts";
import { AppImageSigner, buildAppImage } from "./testing/signed-app-image.ts";

const SECTOR = 4096;
const FIRST_FORMAT: AmbyteStorage = { readable: [1], written: 1, fallback: 1 };

let signer: AppImageSigner;
let release: Uint8Array<ArrayBuffer>;

/** Where the signature sector starts. */
const sectorOf = (image: Uint8Array) => image.length - SECTOR;

function flipped(image: Uint8Array<ArrayBuffer>, offset: number) {
  const changed = image.slice();
  changed[offset] = (changed[offset] ?? 0) ^ 0x01;
  return changed;
}

/** The release with its signature block changed and the block's checksum put right again. */
function withBlock(change: (block: Uint8Array<ArrayBuffer>) => void) {
  const changed = release.slice();
  const block = changed.slice(sectorOf(changed), sectorOf(changed) + 1216);
  change(block);
  changed.set(AppImageSigner.withChecksum(block), sectorOf(changed));
  return changed;
}

async function refusalOf(image: Uint8Array<ArrayBuffer>, trusted = [signer.keyDigest]) {
  const error: unknown = await AmbyteAppImage.verify(image, trusted).catch(
    (thrown: unknown) => thrown,
  );
  return error instanceof AmbyteImageRefusedError ? error.reason : error;
}

beforeAll(async () => {
  signer = await AppImageSigner.create();
  release = await signer.sign(await buildAppImage({ version: "2.25.1" }));
});

describe("AmbyteAppImage.verify", () => {
  it("reads the version and the storage formats of an image a trusted key signed", async () => {
    const image = await AmbyteAppImage.verify(release, [signer.keyDigest]);

    expect(image.version).toBe("2.25.1");
    expect(image.storage).toEqual(FIRST_FORMAT);
  });

  it("reads an image that starts inside a larger buffer", async () => {
    const larger = new Uint8Array(release.length + 7);
    larger.set(release, 7);

    const image = await AmbyteAppImage.verify(larger.subarray(7), [signer.keyDigest]);

    expect(image.version).toBe("2.25.1");
  });

  it("trusts only the reviewed release key by default", async () => {
    expect(AMBYTE_RELEASE_KEY_DIGESTS).toEqual([
      "224fa9409f97a2116f637cf4d07f6c734ec3e2c9a442ecac581be92d8108530f",
    ]);
    await expect(AmbyteAppImage.verify(release)).rejects.toMatchObject({ reason: "untrusted-key" });
  });

  it("refuses a valid signature by another key", async () => {
    const other = await AppImageSigner.create();
    const image = await other.sign(await buildAppImage({ version: "2.25.1" }));

    expect(await refusalOf(image)).toBe("untrusted-key");
  });

  it("refuses an image nobody signed, however far it is padded", async () => {
    const unsigned = await buildAppImage({ version: "2.25.1" });

    expect(await refusalOf(unsigned)).toBe("unsigned");
    expect(await refusalOf(release.slice(0, sectorOf(release)))).toBe("unsigned");
    expect(await refusalOf(release.slice().fill(0xff, sectorOf(release)))).toBe("unsigned");
  });

  it("refuses one flipped byte in the image, wherever it is", async () => {
    expect(await refusalOf(flipped(release, 600))).toBe("damaged");
    // The storage manifest, and the padding after the image.
    expect(await refusalOf(flipped(release, 0x134))).toBe("damaged");
    expect(await refusalOf(flipped(release, sectorOf(release) - 1))).toBe("damaged");
  });

  it("refuses one flipped byte in the signature block, by its checksum", async () => {
    expect(await refusalOf(flipped(release, sectorOf(release) + 900))).toBe("bad-signature");
  });

  it("refuses a signature that does not verify, though the checksum holds", async () => {
    const forged = withBlock((block) => {
      block[900] ^= 0x01;
    });

    expect(await refusalOf(forged)).toBe("bad-signature");
  });

  it("refuses a block naming the trusted key over a signature another key made", async () => {
    const other = await AppImageSigner.create();
    const signedByOther = await other.sign(await buildAppImage({ version: "2.25.1" }));
    const forged = withBlock((block) => {
      const sector = sectorOf(signedByOther);
      block.set(signedByOther.subarray(sector + 812, sector + 1196), 812);
    });

    expect(await refusalOf(forged)).toBe("bad-signature");
  });

  it("refuses a block whose key makes no RSA key", async () => {
    const forged = withBlock((block) => {
      block.fill(0, 36, 424);
    });

    expect(await refusalOf(forged)).toBe("bad-signature");
  });

  it("refuses bytes after the block, which no signature covers", async () => {
    expect(await refusalOf(flipped(release, release.length - 1))).toBe("bad-signature");
  });

  it("refuses a file cut short, or one that is no image", async () => {
    expect(await refusalOf(release.slice(0, release.length - 1))).toBe("damaged");
    expect(await refusalOf(release.slice(0, 200))).toBe("damaged");
    expect(await refusalOf(new Uint8Array(64))).toBe("damaged");
    expect(await refusalOf(new Uint8Array())).toBe("damaged");
  });

  it("names the chip a signed image is built for", async () => {
    const chipOf = async (chipId: number) => {
      const image = await signer.sign(await buildAppImage({ version: "2.25.1", chipId }));
      return (await AmbyteAppImage.verify(image, [signer.keyDigest])).chip;
    };

    expect(await chipOf(9)).toBe("ESP32-S3");
    expect(await chipOf(5)).toBe("ESP32-C3");
    expect(await chipOf(6)).toBe("chip 6");
  });

  it.each<[string, AmbyteStorage | null]>([
    ["no storage manifest", null],
    ["a written format it cannot read", { readable: [2], written: 1, fallback: 1 }],
    ["no fallback format", { readable: [1], written: 1, fallback: 0 }],
  ])("reads no storage from a signed image with %s", async (_name, storage) => {
    const image = await AmbyteAppImage.verify(
      await signer.sign(await buildAppImage({ version: "2.25.1", storage })),
      [signer.keyDigest],
    );

    expect(image.storage).toBeNull();
    expect(image.keepsStorageOf(null)).toBe(false);
  });
});

describe("AmbyteAppImage.keepsStorageOf", () => {
  const imageStoring = async (storage: AmbyteStorage) =>
    AmbyteAppImage.verify(await signer.sign(await buildAppImage({ version: "2.26.0", storage })), [
      signer.keyDigest,
    ]);

  it("keeps the measurements of a unit on the first format, declared or not", async () => {
    const image = await imageStoring({ readable: [1, 2], written: 1, fallback: 1 });

    expect(image.keepsStorageOf(FIRST_FORMAT)).toBe(true);
    expect(image.keepsStorageOf(null)).toBe(true);
  });

  it.each<[string, AmbyteStorage, AmbyteStorage]>([
    ["writes another format", { readable: [1, 2], written: 2, fallback: 1 }, FIRST_FORMAT],
    [
      "goes onto a unit that writes another format",
      { readable: [1, 2], written: 1, fallback: 2 },
      { readable: [1, 2], written: 2, fallback: 1 },
    ],
    [
      "falls back to firmware that writes another format",
      { readable: [1], written: 1, fallback: 2 },
      FIRST_FORMAT,
    ],
    [
      "goes onto a second-format unit, though both name each other",
      { readable: [1, 2], written: 2, fallback: 2 },
      { readable: [1, 2], written: 2, fallback: 2 },
    ],
  ])("does not when it %s", async (_name, storage, running) => {
    const image = await imageStoring(storage);

    expect(image.keepsStorageOf(running)).toBe(false);
  });
});
