import { z } from "zod";

export const RETENTION_SCHEMA_VERSION = 1;
export const RETENTION_MAX_DECISIONS = 25;
export const RETENTION_MAX_BYTES = 256 * 1024;
export const retentionUuid = z.uuid().refine((value) => value === value.toLowerCase());
export const retentionOperator = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/);
export const retentionDigest = z.string().regex(/^[a-f0-9]{64}$/);
// An opaque S3 VersionId is an SDK parameter, never a path or shell fragment.
export const retentionObjectVersion = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9._~+/=-]+$/)
  .refine((value) => value !== "null");
export const retentionCategories = [
  "identity",
  "contacts",
  "equipment",
  "telemetry",
  "seed",
  "communications",
  "legal_evidence",
] as const;
const categories = z
  .array(z.enum(retentionCategories))
  .min(1)
  .max(retentionCategories.length)
  .refine((items) => new Set(items).size === items.length);
const subject = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("account"), id: retentionOperator }).strict(),
  z.object({ kind: z.literal("person"), id: retentionUuid }).strict(),
]);
const date = z.iso.datetime({ offset: true });
const common = {
  supersedes: retentionUuid.optional(),
  id: retentionUuid,
  categories,
  reason: z.string().trim().min(10).max(2000),
  approved: z.literal(true),
  approvedBy: retentionOperator,
  approvedAt: date,
};
export const retentionDecision = z
  .discriminatedUnion("kind", [
    z
      .object({
        ...common,
        kind: z.literal("erase_account"),
        subject: z.object({ kind: z.literal("account"), id: retentionOperator }).strict(),
        caseId: retentionUuid,
        notBefore: date,
      })
      .strict(),
    z
      .object({
        ...common,
        kind: z.literal("redact_person"),
        subject: z.object({ kind: z.literal("person"), id: retentionUuid }).strict(),
        notBefore: date,
      })
      .strict(),
    z.object({ ...common, kind: z.literal("retain"), subject, reviewAt: date }).strict(),
  ])
  .superRefine((decision, ctx) => {
    const end = decision.kind === "retain" ? decision.reviewAt : decision.notBefore;
    if (Date.parse(end) < Date.parse(decision.approvedAt))
      ctx.addIssue({
        code: "custom",
        message: "Decision time precedes approval",
      });
    if (decision.subject.kind === "account" && decision.subject.id === decision.approvedBy)
      ctx.addIssue({
        code: "custom",
        message: "An independent approver is required",
      });
    if (decision.kind !== "retain" && decision.categories.length !== retentionCategories.length)
      ctx.addIssue({
        code: "custom",
        message: "Erasure requires review of all supported categories",
      });
  });
export const retentionManifest = z
  .object({
    schemaVersion: z.literal(RETENTION_SCHEMA_VERSION),
    id: retentionUuid,
    issuedAt: date,
    decisions: z.array(retentionDecision).min(1).max(RETENTION_MAX_DECISIONS),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const ids = new Set<string>();
    const subjects = new Set<string>();
    for (const decision of manifest.decisions) {
      const key = `${decision.subject.kind}:${decision.subject.id}`;
      if (ids.has(decision.id) || subjects.has(key))
        ctx.addIssue({
          code: "custom",
          message: "Duplicate decision or subject",
        });
      ids.add(decision.id);
      subjects.add(key);
      if (Date.parse(decision.approvedAt) > Date.parse(manifest.issuedAt))
        ctx.addIssue({ code: "custom", message: "Manifest precedes approval" });
    }
  });
export type RetentionManifest = z.infer<typeof retentionManifest>;
export type RetentionDecision = z.infer<typeof retentionDecision>;
export const retentionBinding = z
  .object({
    schemaVersion: z.literal(RETENTION_SCHEMA_VERSION),
    objectVersion: retentionObjectVersion,
    manifestDigest: retentionDigest,
  })
  .strict();
export type RetentionBinding = z.infer<typeof retentionBinding>;
export type RetentionCommand =
  | {
      operation: "retention";
      decisionSetId: string;
      operatorId: string;
      execute: false;
      expected?: undefined;
    }
  | {
      operation: "retention";
      decisionSetId: string;
      operatorId: string;
      execute: true;
      expected: RetentionBinding;
    }
  | {
      operation: "replay";
      manifestId: string;
      operatorId: string;
      execute: boolean;
      expected: RetentionBinding;
    };

export function parseRetentionCommand(args: string[]): RetentionCommand {
  if (args[0] === "retention" && args.length === 3)
    return {
      operation: "retention",
      decisionSetId: retentionUuid.parse(args[1]),
      operatorId: retentionOperator.parse(args[2]),
      execute: false,
    };
  if (args[0] === "retention" && args.length === 7 && args[3] === "1" && args[6] === "--execute")
    return {
      operation: "retention",
      decisionSetId: retentionUuid.parse(args[1]),
      operatorId: retentionOperator.parse(args[2]),
      execute: true,
      expected: retentionBinding.parse({
        schemaVersion: 1,
        objectVersion: args[4],
        manifestDigest: args[5],
      }),
    };
  if (args[0] === "replay" && (args.length === 5 || (args.length === 6 && args[5] === "--execute")))
    return {
      operation: "replay",
      manifestId: retentionUuid.parse(args[1]),
      operatorId: retentionOperator.parse(args[4]),
      execute: args.length === 6,
      expected: retentionBinding.parse({
        schemaVersion: 1,
        objectVersion: args[2],
        manifestDigest: args[3],
      }),
    };
  throw new Error("Invalid fixed retention operation or preview binding");
}
