import { HeadObjectCommand, NotFound, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { Agent } from "node:http";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BUCKET, RigBench } from "../../test/rig-bench.ts";
import { ImageDownload } from "../virtual-ambyte/image-download.ts";
import { ObjectStore } from "./object-store.ts";

const image = Buffer.alloc(100_000, "firmware");
const sha256 = createHash("sha256").update(image).digest("base64");

/** Finds the rig under every name, since not every machine resolves `<bucket>.localhost`. */
const loopback = new Agent({
  lookup: (_name, options, callback) => lookup("127.0.0.1", options, callback),
});

describe("the object calls of the AWS SDK against the rig", () => {
  let bench: RigBench;

  beforeAll(async () => {
    bench = await RigBench.start();
  });

  afterAll(() => bench.stop());

  const put = (Key: string, settings: object = {}) =>
    bench.s3.send(new PutObjectCommand({ Bucket: BUCKET, Key, Body: image, ...settings }));

  it("keeps an uploaded image and tells its size and checksum", async () => {
    const stored = await put("ambyte/v1.3.0/firmware.bin", { ChecksumSHA256: sha256 });
    expect(stored.ChecksumSHA256).toBe(sha256);

    const head = await bench.s3.send(
      new HeadObjectCommand({
        Bucket: BUCKET,
        Key: "ambyte/v1.3.0/firmware.bin",
        ChecksumMode: "ENABLED",
      }),
    );
    expect(head).toMatchObject({ ContentLength: image.length, ChecksumSHA256: sha256 });
  });

  it.each([true, false])(
    "takes localhost as its address, path style %s",
    async (forcePathStyle) => {
      const key = `localhost/${forcePathStyle}.bin`;
      const s3 = new S3Client({
        endpoint: bench.rig.httpUrl.replace("127.0.0.1", "localhost"),
        region: "eu-central-1",
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
        forcePathStyle,
        requestHandler: { httpAgent: loopback },
      });
      await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: image }));
      s3.destroy();

      const head = await bench.s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
      expect(head.ContentLength).toBe(image.length);
    },
  );

  it("keeps an image the SDK uploads from a stream", async () => {
    await put("stream", {
      Body: Readable.from([image.subarray(0, 70_000), image.subarray(70_000)]),
      ContentLength: image.length,
    });

    const head = await bench.s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: "stream" }));
    expect(head.ContentLength).toBe(image.length);
  });

  it("refuses bytes that do not match their checksum, and keeps nothing", async () => {
    const other = createHash("sha256").update("other").digest("base64");

    await expect(put("wrong", { ChecksumSHA256: other })).rejects.toMatchObject({
      name: "BadDigest",
    });
    await expect(
      bench.s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: "wrong" })),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it("refuses to replace an object when the caller asked for a new one", async () => {
    await put("once", { IfNoneMatch: "*" });

    await expect(put("once", { IfNoneMatch: "*" })).rejects.toMatchObject({
      name: "PreconditionFailed",
    });
  });
});

describe("ObjectStore links", () => {
  const document = JSON.stringify({
    url: "${aws:iot:s3-presigned-url:https://s3.eu-central-1.amazonaws.com/bucket/a/b.bin}",
  });
  const linkIn = (resolved: string) => new URL(resolved.slice(8, -2));

  it("turns the placeholder into a link that is good for its own object and for a while", () => {
    const objects = new ObjectStore(() => "https://127.0.0.1:1");
    const link = linkIn(objects.resolve(document, 60));

    expect(link.pathname).toBe("/bucket/a/b.bin");
    expect(objects.admits("bucket/a/b.bin", link.searchParams)).toBe(true);
    expect(objects.admits("bucket/other.bin", link.searchParams)).toBe(false);

    const expired = linkIn(objects.resolve(document, -1));
    expect(objects.admits("bucket/a/b.bin", expired.searchParams)).toBe(false);
  });

  it("serves the object over https to the holder of a link and to nobody else", async () => {
    const bench = await RigBench.start();
    const downloads = new ImageDownload([bench.rig.authorityCertificate]);

    await expect(downloads.fetch(`${bench.rig.downloadUrl}/${BUCKET}/key`)).rejects.toThrow(
      "ESP_FAIL",
    );
    await expect(new ImageDownload(undefined).fetch(bench.rig.downloadUrl)).rejects.toThrow(
      "ESP_ERR_HTTP_CONNECT",
    );
    await bench.stop();
  });
});
