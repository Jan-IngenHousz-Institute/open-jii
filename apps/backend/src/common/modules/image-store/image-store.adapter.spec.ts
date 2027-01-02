import { Test } from "@nestjs/testing";
import sharp from "sharp";

import { AppError, assertFailure, assertSuccess, failure, success } from "../../utils/fp-utils";
import type { Result } from "../../utils/fp-utils";
import { AwsAdapter } from "../aws/aws.adapter";
import type { ImagesConfig } from "../aws/services/config/config.types";
import { ImageStoreAdapter } from "./image-store.adapter";
import { ImageProcessingService } from "./services/processing/processing.service";

const OWNER = "7f0c1a52-3a7e-4c52-9d3b-0a4f5a1f9e11";
const NAME = "3b1f6c0e-9d2a-4c57-8e41-6a0b5d7f2c93";
const BASE = "https://images.test.org";
const OWN_KEY = `avatars/${OWNER}/${NAME}.webp`;

const configured: ImagesConfig = {
  bucketName: "test-images",
  baseUrl: BASE,
  cloudfrontDistributionId: "E123",
  endpoint: "",
  selfCheckEnabled: false,
};

async function storeWith(config: Partial<ImagesConfig> = {}) {
  const calls: string[] = [];
  const aws = {
    getImagesConfig: () => ({ ...configured, ...config }),
    putImage: vi.fn<AwsAdapter["putImage"]>(() => {
      calls.push("put");
      return Promise.resolve(success(undefined));
    }),
    deleteImage: vi.fn<AwsAdapter["deleteImage"]>(() => {
      calls.push("delete");
      return Promise.resolve(success(undefined));
    }),
    listImages: vi.fn<AwsAdapter["listImages"]>(() => {
      calls.push("list");
      return Promise.resolve(success([]));
    }),
    deleteImages: vi.fn<AwsAdapter["deleteImages"]>(() => {
      calls.push("delete many");
      return Promise.resolve(success(undefined));
    }),
    invalidateDistribution: vi.fn<AwsAdapter["invalidateDistribution"]>(() => {
      calls.push("invalidate");
      return Promise.resolve(success(undefined));
    }),
  };
  const module = await Test.createTestingModule({
    providers: [ImageStoreAdapter, ImageProcessingService, { provide: AwsAdapter, useValue: aws }],
  }).compile();
  return { store: module.get(ImageStoreAdapter), aws, calls };
}

/** Puts a bucket that remembers behind the two methods `deleteAll` uses. */
function holdImages(aws: Awaited<ReturnType<typeof storeWith>>["aws"], keys: string[]) {
  const bucket = new Set(keys);
  aws.listImages.mockImplementation((prefix) =>
    Promise.resolve(success([...bucket].filter((key) => key.startsWith(prefix)))),
  );
  aws.deleteImages.mockImplementation((removed) => {
    removed.forEach((key) => bucket.delete(key));
    return Promise.resolve(success(undefined));
  });
  return bucket;
}

function photo(): Promise<Buffer> {
  return sharp({ create: { width: 300, height: 300, channels: 3, background: "#2f7d4f" } })
    .jpeg()
    .toBuffer();
}

describe("ImageStoreAdapter", () => {
  describe("store", () => {
    it("saves the image under the owner's folder, under a new name, and answers its key", async () => {
      const { store, aws } = await storeWith();

      const result = await store.store({ kind: "avatar", ownerId: OWNER, bytes: await photo() });

      assertSuccess(result);
      expect(aws.putImage).toHaveBeenCalledTimes(1);
      const [sent] = aws.putImage.mock.calls[0];
      expect(sent.key).toMatch(
        new RegExp(`^avatars/${OWNER}/[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}\\.webp$`),
      );
      expect(sent.contentType).toBe("image/webp");
      expect(sent.cacheControl).toBe("public, max-age=300, s-maxage=86400");
      expect((await sharp(sent.body).metadata()).format).toBe("webp");
      expect(result.value).toEqual({ key: sent.key });
    });

    it("keeps the same image twice when it is uploaded twice, and deletes one without the other", async () => {
      const { store, aws } = await storeWith();
      const bucket = new Set<string>();
      aws.putImage.mockImplementation(({ key }) => {
        bucket.add(key);
        return Promise.resolve(success(undefined));
      });
      aws.deleteImage.mockImplementation((key) => {
        bucket.delete(key);
        return Promise.resolve(success(undefined));
      });
      const owner = { kind: "avatar", ownerId: OWNER } as const;
      const bytes = await photo();

      const first = await store.store({ ...owner, bytes });
      const second = await store.store({ ...owner, bytes });

      assertSuccess(first);
      assertSuccess(second);
      expect(bucket.size).toBe(2);
      expect([...bucket]).toEqual([first.value.key, second.value.key]);

      assertSuccess(await store.delete({ ...owner, key: first.value.key }));

      expect([...bucket]).toEqual([second.value.key]);
    });

    it("sends nothing to the bucket when a check refuses the file", async () => {
      const { store, calls } = await storeWith();

      const result = await store.store({
        kind: "avatar",
        ownerId: OWNER,
        bytes: Buffer.from("not an image"),
      });

      assertFailure(result);
      expect(result.error.code).toBe("IMAGE_NOT_SUPPORTED");
      expect(calls).toEqual([]);
    });

    it("answers a failed write", async () => {
      const { store, aws } = await storeWith();
      aws.putImage.mockResolvedValue(failure(AppError.internal("no", "AWS_S3_WRITE_FAILED")));

      const result = await store.store({ kind: "avatar", ownerId: OWNER, bytes: await photo() });

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_WRITE_FAILED");
    });
  });

  describe("delete", () => {
    it("removes the object first, then the CDN's copy of that one path", async () => {
      const { store, aws, calls } = await storeWith();

      const result = await store.delete({ kind: "avatar", ownerId: OWNER, key: OWN_KEY });

      assertSuccess(result);
      expect(result.value).toEqual({ deleted: true });
      expect(calls).toEqual(["delete", "invalidate"]);
      expect(aws.deleteImage).toHaveBeenCalledWith(OWN_KEY);
      expect(aws.invalidateDistribution).toHaveBeenCalledWith({
        distributionId: "E123",
        paths: [`/${OWN_KEY}`],
      });
    });

    it("deletes what store answered", async () => {
      const { store, aws } = await storeWith();
      const stored = await store.store({ kind: "avatar", ownerId: OWNER, bytes: await photo() });
      assertSuccess(stored);

      const result = await store.delete({
        kind: "avatar",
        ownerId: OWNER,
        key: stored.value.key,
      });

      assertSuccess(result);
      expect(result.value.deleted).toBe(true);
      expect(aws.deleteImage).toHaveBeenCalledWith(aws.putImage.mock.calls[0][0].key);
    });

    it("succeeds again for a key already deleted", async () => {
      const { store } = await storeWith();
      const request = { kind: "avatar", ownerId: OWNER, key: OWN_KEY } as const;

      const answers = [await store.delete(request), await store.delete(request)];

      expect(answers).toEqual([success({ deleted: true }), success({ deleted: true })]);
    });

    it.each([
      ["another owner's image", `avatars/someone-else/${NAME}.webp`],
      [
        "another owner's image, with an id as long as this one",
        `avatars/${OWNER.replace(/1$/, "2")}/${NAME}.webp`,
      ],
      ["an owner whose id starts with this one", `avatars/${OWNER}2/${NAME}.webp`],
      ["another kind's folder", `logos/${OWNER}/${NAME}.webp`],
      ["another extension", `avatars/${OWNER}/${NAME}.jpeg`],
      ["a name that is not a UUID", `avatars/${OWNER}/photo.webp`],
      ["a UUID in capitals", `avatars/${OWNER}/${NAME.toUpperCase()}.webp`],
      ["a UUID one character short", `avatars/${OWNER}/${NAME.slice(1)}.webp`],
      ["a UUID one character long", `avatars/${OWNER}/a${NAME}.webp`],
      ["a UUID without its dashes", `avatars/${OWNER}/${NAME.replaceAll("-", "")}.webp`],
      ["a content hash", `avatars/${OWNER}/${"a".repeat(64)}.webp`],
      ["a key that climbs out", `avatars/${OWNER}/../someone-else/${NAME}.webp`],
      ["a key that climbs back in", `avatars/${OWNER}/../${OWNER}/${NAME}.webp`],
      ["a key with a leading slash", `/${OWN_KEY}`],
      ["a key with something after it", `${OWN_KEY}?v=2`],
      ["the image's full address", `${BASE}/${OWN_KEY}`],
      ["an outside address", "https://avatars.githubusercontent.com/u/1?v=4"],
      ["an empty key", ""],
    ])("does nothing for %s, and says so", async (_, key) => {
      const { store, calls } = await storeWith();

      const result = await store.delete({ kind: "avatar", ownerId: OWNER, key });

      assertSuccess(result);
      expect(result.value).toEqual({ deleted: false });
      expect(calls).toEqual([]);
    });

    it("leaves the CDN alone when the object could not be removed", async () => {
      const { store, aws, calls } = await storeWith();
      aws.deleteImage.mockResolvedValue(failure(AppError.internal("no", "AWS_S3_DELETE_FAILED")));

      const result = await store.delete({ kind: "avatar", ownerId: OWNER, key: OWN_KEY });

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_DELETE_FAILED");
      expect(calls).toEqual([]);
    });

    it("fails when the invalidation fails", async () => {
      const { store, aws } = await storeWith();
      aws.invalidateDistribution.mockResolvedValue(
        failure(AppError.internal("no", "AWS_CLOUDFRONT_INVALIDATE_FAILED")),
      );

      const result = await store.delete({ kind: "avatar", ownerId: OWNER, key: OWN_KEY });

      assertFailure(result);
      expect(result.error.code).toBe("AWS_CLOUDFRONT_INVALIDATE_FAILED");
    });

    it("skips the invalidation where there is no CDN", async () => {
      const { store, calls } = await storeWith({ cloudfrontDistributionId: "" });

      const result = await store.delete({ kind: "avatar", ownerId: OWNER, key: OWN_KEY });

      assertSuccess(result);
      expect(result.value).toEqual({ deleted: true });
      expect(calls).toEqual(["delete"]);
    });
  });

  describe("urlOf", () => {
    it("joins the base address and the key with one slash", async () => {
      const { store, calls } = await storeWith();

      expect(store.urlOf(OWN_KEY)).toBe(`https://images.test.org/avatars/${OWNER}/${NAME}.webp`);
      expect(calls).toEqual([]);
    });

    it("answers null where the store is not configured", async () => {
      const { store } = await storeWith({ bucketName: "", baseUrl: "" });

      expect(store.urlOf(OWN_KEY)).toBeNull();
    });

    it("follows the base address when that changes", async () => {
      const { store } = await storeWith({ baseUrl: "http://localhost:9005/bucket" });

      expect(store.urlOf(OWN_KEY)).toBe(`http://localhost:9005/bucket/${OWN_KEY}`);
    });
  });

  describe("deleteAll", () => {
    const own = ["1", "2", "3"].map((name) => `avatars/${OWNER}/${name}.webp`);
    const others = [
      `avatars/someone-else/1.webp`,
      `avatars/${OWNER}2/1.webp`,
      `logos/${OWNER}/1.webp`,
    ];
    const request = { kind: "avatar", ownerId: OWNER } as const;

    it("deletes every image of the owner and nobody else's", async () => {
      const { store, aws } = await storeWith();
      const bucket = holdImages(aws, [...own, ...others]);

      const result = await store.deleteAll(request);

      assertSuccess(result);
      expect(result.value).toEqual({ deleted: 3 });
      expect(aws.listImages.mock.calls).toEqual([[`avatars/${OWNER}/`]]);
      expect(aws.deleteImages.mock.calls).toEqual([[own]]);
      expect([...bucket]).toEqual(others);
    });

    it("then drops the owner's folder from the CDN, as one path", async () => {
      const { store, aws, calls } = await storeWith();
      aws.listImages.mockResolvedValue(success(own));

      assertSuccess(await store.deleteAll(request));

      expect(calls).toEqual(["delete many", "invalidate"]);
      expect(aws.invalidateDistribution).toHaveBeenCalledWith({
        distributionId: "E123",
        paths: [`/avatars/${OWNER}/*`],
      });
    });

    it("answers zero for an owner with no image, and still drops the folder from the CDN", async () => {
      const { store, aws } = await storeWith();

      const result = await store.deleteAll(request);

      assertSuccess(result);
      expect(result.value).toEqual({ deleted: 0 });
      expect(aws.invalidateDistribution.mock.calls).toEqual([
        [{ distributionId: "E123", paths: [`/avatars/${OWNER}/*`] }],
      ]);
    });

    it("answers zero the second time", async () => {
      const { store, aws } = await storeWith();
      holdImages(aws, own);

      const answers = [await store.deleteAll(request), await store.deleteAll(request)];

      expect(answers).toEqual([success({ deleted: 3 }), success({ deleted: 0 })]);
    });

    it("drops the folder from the CDN after a failure halfway, and leaves the rest for the next call", async () => {
      const { store, aws, calls } = await storeWith();
      const bucket = holdImages(aws, [...own, ...others]);
      aws.deleteImages.mockImplementationOnce(() => {
        bucket.delete(own[0]);
        return Promise.resolve(failure(AppError.internal("no", "AWS_S3_DELETE_FAILED")));
      });

      const first = await store.deleteAll(request);

      assertFailure(first);
      expect(first.error.code).toBe("AWS_S3_DELETE_FAILED");
      expect(calls).toEqual(["invalidate"]);
      expect(aws.invalidateDistribution).toHaveBeenCalledWith({
        distributionId: "E123",
        paths: [`/avatars/${OWNER}/*`],
      });

      const second = await store.deleteAll(request);

      expect(second).toEqual(success({ deleted: 2 }));
      expect([...bucket]).toEqual(others);
      expect(calls).toEqual(["invalidate", "invalidate"]);
    });

    it("answers the failed delete when the invalidation fails too", async () => {
      const { store, aws } = await storeWith();
      aws.deleteImages.mockResolvedValue(failure(AppError.internal("no", "AWS_S3_DELETE_FAILED")));
      aws.invalidateDistribution.mockResolvedValue(
        failure(AppError.internal("no", "AWS_CLOUDFRONT_INVALIDATE_FAILED")),
      );

      const result = await store.deleteAll(request);

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_DELETE_FAILED");
      expect(aws.invalidateDistribution).toHaveBeenCalledTimes(1);
    });

    it("sends no invalidation after a failed delete where there is no CDN", async () => {
      const { store, aws, calls } = await storeWith({ cloudfrontDistributionId: "" });
      aws.deleteImages.mockResolvedValue(failure(AppError.internal("no", "AWS_S3_DELETE_FAILED")));

      const result = await store.deleteAll(request);

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_DELETE_FAILED");
      expect(calls).toEqual(["list"]);
    });

    it("deletes nothing when the images cannot be listed", async () => {
      const { store, aws, calls } = await storeWith();
      aws.listImages.mockResolvedValue(failure(AppError.internal("no", "AWS_S3_LIST_FAILED")));

      const result = await store.deleteAll(request);

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_LIST_FAILED");
      expect(calls).toEqual([]);
    });

    it("leaves a failed invalidation for the next call to finish", async () => {
      const { store, aws, calls } = await storeWith();
      const bucket = holdImages(aws, own);
      aws.invalidateDistribution.mockResolvedValueOnce(
        failure(AppError.internal("no", "AWS_CLOUDFRONT_INVALIDATE_FAILED")),
      );

      const first = await store.deleteAll(request);

      assertFailure(first);
      expect(first.error.code).toBe("AWS_CLOUDFRONT_INVALIDATE_FAILED");
      expect(bucket.size).toBe(0);
      expect(calls).toEqual([]);

      expect(await store.deleteAll(request)).toEqual(success({ deleted: 0 }));
      expect(calls).toEqual(["invalidate"]);
    });

    it("fails when the invalidation of an empty folder fails", async () => {
      const { store, aws } = await storeWith();
      aws.invalidateDistribution.mockResolvedValue(
        failure(AppError.internal("no", "AWS_CLOUDFRONT_INVALIDATE_FAILED")),
      );

      const result = await store.deleteAll(request);

      assertFailure(result);
      expect(result.error.code).toBe("AWS_CLOUDFRONT_INVALIDATE_FAILED");
    });

    it("skips the invalidation where there is no CDN", async () => {
      const { store, aws, calls } = await storeWith({ cloudfrontDistributionId: "" });
      holdImages(aws, own);

      expect(await store.deleteAll(request)).toEqual(success({ deleted: 3 }));
      expect(calls).toEqual([]);
    });
  });

  it.each(["../someone-else", "a/b", "a.b", "", "a b"])(
    "refuses the owner id %j as a server fault, before anything is sent",
    async (ownerId) => {
      const { store, calls } = await storeWith();

      const answers: Result<unknown>[] = [
        await store.store({ kind: "avatar", ownerId, bytes: await photo() }),
        await store.delete({
          kind: "avatar",
          ownerId,
          key: `avatars/${ownerId}/${NAME}.webp`,
        }),
        await store.deleteAll({ kind: "avatar", ownerId }),
      ];

      for (const answer of answers) {
        assertFailure(answer);
        expect(answer.error.statusCode).toBe(500);
      }
      expect(calls).toEqual([]);
    },
  );

  it("answers 503 for every method where the store is not configured", async () => {
    const { store, calls } = await storeWith({ bucketName: "", baseUrl: "" });

    const answers: Result<unknown>[] = [
      await store.store({ kind: "avatar", ownerId: OWNER, bytes: await photo() }),
      await store.delete({ kind: "avatar", ownerId: OWNER, key: OWN_KEY }),
      await store.deleteAll({ kind: "avatar", ownerId: OWNER }),
    ];

    for (const answer of answers) {
      assertFailure(answer);
      expect(answer.error.statusCode).toBe(503);
      expect(answer.error.code).toBe("IMAGE_STORE_NOT_CONFIGURED");
    }
    expect(calls).toEqual([]);
  });
});
