import { z } from "zod";

import { zRowRevision } from "../../shared/revision.ts";
import { zJsonValue, zProtocolFamily } from "../protocol/protocol.schema.ts";

export const zValidateProtocolJson = z.strictObject({
  family: zProtocolFamily,
  code: zJsonValue,
});

// The validator needs the offending fields intact to return repair diagnostics.
export const zValidateWorkbookDraft = z.strictObject({
  cells: z.array(zJsonValue),
});

export const zDraftDiagnostic = z.object({
  level: z.enum(["error", "warning"]),
  code: z.string().min(1),
  cellId: z.string().optional(),
  field: z.string().optional(),
  path: z.array(z.union([z.string(), z.int().nonnegative()])),
  message: z.string().min(1),
});

export const zDraftValidation = z.object({
  ok: z.boolean(),
  diagnostics: z.array(zDraftDiagnostic),
});

export const zRevision = zRowRevision;

export type DraftDiagnostic = z.infer<typeof zDraftDiagnostic>;
export type DraftValidation = z.infer<typeof zDraftValidation>;
