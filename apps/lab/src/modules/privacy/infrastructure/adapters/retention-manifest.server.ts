import { createHash } from "node:crypto";

import {
  RETENTION_MAX_BYTES,
  retentionDigest,
  retentionManifest,
} from "../../core/models/retention.ts";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
/** Operator-side serializer. The output belongs in the restricted versioned object, not logs. */
export function createRetentionManifest(input: unknown) {
  const parsed = retentionManifest.safeParse(input);
  if (!parsed.success) throw new Error("Invalid approved owner retention manifest");
  const manifest = {
    ...parsed.data,
    decisions: [...parsed.data.decisions]
      .sort((a, b) => a.id.localeCompare(b.id, "en"))
      .map((decision) => ({
        ...decision,
        categories: [...decision.categories].sort(),
      })),
  };
  const text = canonical(manifest);
  if (Buffer.byteLength(text, "utf8") > RETENTION_MAX_BYTES)
    throw new Error("Retention manifest exceeds byte limit");
  return {
    manifest,
    canonical: text,
    digest: createHash("sha256").update(text, "utf8").digest("hex"),
  };
}
export function parseRetentionManifest(bytes: Uint8Array, expectedDigest?: string) {
  if (bytes.byteLength > RETENTION_MAX_BYTES)
    throw new Error("Retention manifest exceeds byte limit");
  let text: string;
  let input: unknown;
  try {
    // Preserve a BOM in the decoded string so JSON.parse refuses it. Silently
    // stripping it would accept bytes other than the canonical UTF-8 content.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    input = JSON.parse(text);
  } catch {
    throw new Error("Invalid retention manifest encoding");
  }
  const result = createRetentionManifest(input);
  // Strict canonical bytes reject duplicate JSON keys and ambiguous encodings.
  if (text !== result.canonical && text !== `${result.canonical}\n`)
    throw new Error("Retention manifest must use canonical JSON");
  if (expectedDigest !== undefined && retentionDigest.parse(expectedDigest) !== result.digest)
    throw new Error("Retention manifest digest mismatch");
  return result;
}
