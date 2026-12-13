import { expect, it } from "vitest";

import { emptyRetentionCounts, retentionResult } from "./retention-result.ts";

const base = {
  ...emptyRetentionCounts(),
  operation: "retention",
  execute: false,
  schemaVersion: 1,
  decisionSetId: "9f7b4c3f-9f5c-4a6f-9187-07d00d672777",
  objectVersion: "Version-1",
  manifestDigest: "a".repeat(64),
};
it("accepts only the strict operation-specific numeric projection", () => {
  for (const execute of [false, true]) {
    expect(retentionResult.safeParse({ ...base, execute }).success).toBe(true);
    const { decisionSetId, ...common } = base;
    expect(
      retentionResult.safeParse({
        ...common,
        operation: "replay",
        manifestId: decisionSetId,
        execute,
      }).success,
    ).toBe(true);
  }
  for (const invalid of [
    { ...base, execute: "false" },
    { ...base, schemaVersion: true },
    { ...base, people: true },
    { ...base, people: 0.1 },
    { ...base, people: "1" },
    { ...base, events: 1_000_001 },
    { ...base, subjectId: "private" },
    { ...base, manifestId: base.decisionSetId },
    { ...base, operation: "replay" },
    { ...base, tombstone: "private" },
  ])
    expect(retentionResult.safeParse(invalid).success).toBe(false);
});
