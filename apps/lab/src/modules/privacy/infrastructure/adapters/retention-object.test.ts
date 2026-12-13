import { expect, it, vi } from "vitest";

import { createRetentionManifest } from "./retention-manifest.server.ts";
import { createManifestReader } from "./retention-object.server.ts";
import type { ManifestTransport } from "./retention-object.server.ts";

const id = "9f7b4c3f-9f5c-4a6f-9187-07d00d672777";
const env = {
  AWS_REGION: "eu-central-1",
  PRIVACY_MANIFEST_REGION: "eu-central-1",
  PRIVACY_MANIFEST_BUCKET: "equipment-privacy-fixture",
  PRIVACY_MANIFEST_PREFIX: "restricted/retention/",
  PRIVACY_MANIFEST_OWNER_ACCOUNT: "123456789012",
  PRIVACY_MANIFEST_KMS_KEY_ARN:
    "arn:aws:kms:eu-central-1:123456789012:key/9f7b4c3f-9f5c-4a6f-9187-07d00d672777",
};
const source = createRetentionManifest({
  schemaVersion: 1,
  id,
  issuedAt: "2026-11-13T00:00:00Z",
  decisions: [
    {
      id: "2dbe0c64-56d7-4820-9069-40c90f600945",
      kind: "retain",
      subject: { kind: "person", id },
      categories: ["contacts"],
      reason: "Purpose remains necessary for an unresolved obligation",
      approved: true,
      approvedBy: "fixture-admin",
      approvedAt: "2026-11-13T00:00:00Z",
      reviewAt: "2027-01-01T00:00:00Z",
    },
  ],
});
async function* body(text = source.canonical) {
  yield Buffer.from(text);
}
const response = () => ({
  VersionId: "exact-version",
  ContentLength: Buffer.byteLength(source.canonical),
  ServerSideEncryption: "aws:kms",
  SSEKMSKeyId: env.PRIVACY_MANIFEST_KMS_KEY_ARN,
  Body: body(),
});
it("uses one scoped GetObject, expected owner and exact replay version without arbitrary paths", async () => {
  const read = vi.fn<ManifestTransport>(async () => response());
  const reader = createManifestReader(env, read);
  expect((await reader(id)).digest).toBe(source.digest);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0]).toEqual({
    Bucket: env.PRIVACY_MANIFEST_BUCKET,
    Key: `restricted/retention/${id}.json`,
    ExpectedBucketOwner: "123456789012",
  });
  await reader(id, {
    schemaVersion: 1,
    objectVersion: "exact-version",
    manifestDigest: source.digest,
  });
  expect(read.mock.calls[1][0].VersionId).toBe("exact-version");
  await expect(reader("../../other")).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(2);
});
it("refuses missing/wrong versions, key encryption, content identity and streaming overflow", async () => {
  for (const changed of [
    { VersionId: undefined },
    { VersionId: "null" },
    { VersionId: "different" },
    { SSEKMSKeyId: "other-key" },
    { ServerSideEncryption: "AES256" },
    {
      Body: body(source.canonical.replace(id, "ab25afc0-f6f3-4df4-a424-c152a2f90bcf")),
    },
    { ContentLength: 1, Body: body("x".repeat(262145)) },
  ]) {
    const read = vi.fn<ManifestTransport>(async () => ({
      ...response(),
      ...changed,
    }));
    const reader = createManifestReader(env, read);
    await expect(
      reader(id, {
        schemaVersion: 1,
        objectVersion: "exact-version",
        manifestDigest: source.digest,
      }),
    ).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  }
});
it("refuses unreviewed transport configuration", () => {
  for (const changed of [
    { PRIVACY_MANIFEST_REGION: "us-east-1" },
    { PRIVACY_MANIFEST_PREFIX: "../outside/" },
    { PRIVACY_MANIFEST_BUCKET: "https://other" },
    {
      PRIVACY_MANIFEST_KMS_KEY_ARN:
        "arn:aws:kms:us-east-1:123456789012:key/9f7b4c3f-9f5c-4a6f-9187-07d00d672777",
    },
  ])
    expect(() => createManifestReader({ ...env, ...changed })).toThrow();
});
