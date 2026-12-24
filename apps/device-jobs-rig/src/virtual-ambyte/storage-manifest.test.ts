import { describe, expect, it } from "vitest";

import { FIRST_MANIFEST } from "../../test/storage-manifest-bytes.ts";
import { StorageManifest } from "./storage-manifest.ts";

type Numbers = [number, number, number];

describe("StorageManifest", () => {
  it("decodes the firmware's own vector", () => {
    expect(StorageManifest.decode(FIRST_MANIFEST)).toEqual(new StorageManifest(2, 1, 1));
  });

  it.each([
    ["another magic", 0, 0x58],
    ["another schema", 8, 2],
    ["another length", 10, 31],
    ["another chip", 12, 5],
    ["a reserved half word", 14, 1],
    ["reserved flags", 28, 1],
    ["format 0 as readable", 16, 3],
    ["a written format it cannot read", 20, 2],
    ["no fallback format", 24, 0],
  ])("refuses bytes with %s", (_name, offset, value) => {
    const bytes = Buffer.from(FIRST_MANIFEST);
    bytes[offset] = value;

    expect(StorageManifest.decode(bytes)).toBeUndefined();
  });

  // The decisions in docs/signed-image-vectors.json of ambyte-iot, at commit 2f97061090.
  it.each<[string, Numbers, Numbers, number, string | undefined]>([
    ["legacy-v1-compatible", [2, 1, 1], [2, 1, 1], 2, undefined],
    ["new-reader-still-writes-v1", [2, 1, 1], [6, 1, 1], 2, undefined],
    ["new-writer-before-reader", [2, 1, 1], [6, 2, 1], 2, "fallback_cannot_read_written"],
    ["qualified-reader-can-fallback", [6, 1, 1], [6, 2, 1], 2, undefined],
    ["rollback-left-v2-present", [6, 1, 1], [2, 1, 1], 6, "candidate_cannot_read_present"],
    ["unknown-write31", [2, 1, 1], [2147483650, 31, 1], 2, "fallback_cannot_read_written"],
    ["missing-fallback", [2, 1, 1], [2, 1, 0], 2, "candidate_manifest_invalid"],
    ["wrong-qualified-fallback", [2, 1, 1], [2, 1, 2], 2, "qualified_fallback_mismatch"],
    ["missing-running", [0, 0, 0], [2, 1, 1], 2, "running_manifest_invalid"],
    ["empty-present", [2, 1, 1], [2, 1, 1], 0, "present_versions_invalid"],
    ["safe-downgrade", [6, 2, 1], [6, 1, 2], 6, undefined],
    ["unsafe-downgrade", [6, 2, 1], [2, 1, 2], 6, "candidate_cannot_read_present"],
  ])("decides the firmware's vector %s", (_name, running, candidate, present, refusal) => {
    const decision = new StorageManifest(...running).refusalOf(
      new StorageManifest(...candidate),
      present,
    );

    expect(decision).toBe(refusal);
  });
});
