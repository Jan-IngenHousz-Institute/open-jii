import { z } from "zod";

import { retentionDigest, retentionObjectVersion, retentionUuid } from "./retention.ts";

const count = z.number().int().min(0).max(1_000_000);
export const retentionCounts = z
  .object({
    decisions: count,
    accountErasures: count,
    personRedactions: count,
    retained: count,
    alreadyApplied: count,
    people: count,
    requests: count,
    proposals: count,
    proposalMessages: count,
    allocations: count,
    events: count,
    relatedAssets: count,
    seedActors: count,
    seedTextRows: count,
  })
  .strict();
const common = {
  ...retentionCounts.shape,
  execute: z.boolean(),
  schemaVersion: z.literal(1),
  objectVersion: retentionObjectVersion,
  manifestDigest: retentionDigest,
};
export const retentionResult = z.discriminatedUnion("operation", [
  z
    .object({
      ...common,
      operation: z.literal("retention"),
      decisionSetId: retentionUuid,
    })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("replay"),
      manifestId: retentionUuid,
    })
    .strict(),
]);
export type RetentionCounts = z.infer<typeof retentionCounts>;
export type RetentionResult = z.infer<typeof retentionResult>;
export function emptyRetentionCounts(): RetentionCounts {
  return {
    decisions: 0,
    accountErasures: 0,
    personRedactions: 0,
    retained: 0,
    alreadyApplied: 0,
    people: 0,
    requests: 0,
    proposals: 0,
    proposalMessages: 0,
    allocations: 0,
    events: 0,
    relatedAssets: 0,
    seedActors: 0,
    seedTextRows: 0,
  };
}
