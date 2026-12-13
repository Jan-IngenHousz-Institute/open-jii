import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { GetObjectCommandInput } from "@aws-sdk/client-s3";
import { z } from "zod";

import {
  RETENTION_MAX_BYTES,
  retentionBinding,
  retentionObjectVersion,
  retentionUuid,
} from "../../core/models/retention.ts";
import type { RetentionBinding } from "../../core/models/retention.ts";
import { parseRetentionManifest } from "./retention-manifest.server.ts";

interface ManifestResponse {
  VersionId?: string;
  ContentLength?: number;
  ServerSideEncryption?: string;
  SSEKMSKeyId?: string;
  Body?: AsyncIterable<Uint8Array>;
}
export type ManifestTransport = (
  input: GetObjectCommandInput,
  signal: AbortSignal,
) => Promise<ManifestResponse>;
const region = z.string().regex(/^[a-z]{2}-[a-z]+-\d$/);
const configSchema = z
  .object({
    bucket: z
      .string()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9][a-z0-9.-]+[a-z0-9]$/)
      .refine((s) => !s.includes("..") && !/^\d+\.\d+\.\d+\.\d+$/.test(s)),
    prefix: z
      .string()
      .min(1)
      .max(300)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/$/),
    region,
    account: z.string().regex(/^\d{12}$/),
    kmsKey: z.string(),
  })
  .strict()
  .refine(
    (c) =>
      c.kmsKey === `arn:aws:kms:${c.region}:${c.account}:key/${c.kmsKey.split("/").at(-1)}` &&
      retentionUuid.safeParse(c.kmsKey.split("/").at(-1)).success,
  );
function byteStream(value: unknown): value is AsyncIterable<Uint8Array> {
  return (
    value !== null &&
    typeof value === "object" &&
    Symbol.asyncIterator in value &&
    typeof value[Symbol.asyncIterator] === "function"
  );
}
/** Fixed task metadata only. Neither dispatch arguments nor manifest data can choose a location. */
export function createManifestReader(
  env: Record<string, string | undefined>,
  transport?: ManifestTransport,
) {
  const config = configSchema.parse({
    bucket: env.PRIVACY_MANIFEST_BUCKET,
    prefix: env.PRIVACY_MANIFEST_PREFIX,
    region: env.PRIVACY_MANIFEST_REGION,
    account: env.PRIVACY_MANIFEST_OWNER_ACCOUNT,
    kmsKey: env.PRIVACY_MANIFEST_KMS_KEY_ARN,
  });
  if (config.region !== env.AWS_REGION)
    throw new Error("Manifest region differs from reviewed task region");
  return async (id: string, expected?: RetentionBinding) => {
    retentionUuid.parse(id);
    if (expected) retentionBinding.parse(expected);
    const client = transport ? undefined : new S3Client({ region: config.region, maxAttempts: 1 });
    const read: ManifestTransport =
      transport ??
      (async (input, signal) => {
        if (!client) throw new Error("Manifest transport unavailable");
        const result = await client.send(new GetObjectCommand(input), {
          abortSignal: signal,
        });
        if (result.$metadata.httpStatusCode !== 200 || !byteStream(result.Body))
          throw new Error("Invalid manifest response");
        return { ...result, Body: result.Body };
      });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = async () => {
      const response = await read(
        {
          Bucket: config.bucket,
          Key: `${config.prefix}${id}.json`,
          ExpectedBucketOwner: config.account,
          ...(expected ? { VersionId: expected.objectVersion } : {}),
        },
        controller.signal,
      );
      const objectVersion = retentionObjectVersion.parse(response.VersionId);
      if (expected && objectVersion !== expected.objectVersion)
        throw new Error("Manifest response version mismatch");
      if (response.ServerSideEncryption !== "aws:kms" || response.SSEKMSKeyId !== config.kmsKey)
        throw new Error("Manifest encryption differs from reviewed key");
      if (
        !response.Body ||
        !Number.isSafeInteger(response.ContentLength) ||
        (response.ContentLength ?? 0) < 1 ||
        (response.ContentLength ?? 0) > RETENTION_MAX_BYTES
      )
        throw new Error("Manifest response length refused");
      const chunks: Uint8Array[] = [];
      let length = 0;
      for await (const chunk of response.Body) {
        if (!(chunk instanceof Uint8Array)) throw new Error("Manifest response encoding refused");
        length += chunk.byteLength;
        if (length > RETENTION_MAX_BYTES) throw new Error("Manifest exceeds streaming byte limit");
        chunks.push(chunk);
      }
      if (length !== response.ContentLength) throw new Error("Manifest response length mismatch");
      const parsed = parseRetentionManifest(Buffer.concat(chunks), expected?.manifestDigest);
      if (parsed.manifest.id !== id) throw new Error("Manifest identity mismatch");
      return { ...parsed, objectVersion };
    };
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("Manifest read timed out"));
          }, 30000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
      client?.destroy();
    }
  };
}
