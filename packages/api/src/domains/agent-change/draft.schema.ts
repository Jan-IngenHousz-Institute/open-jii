import { z } from "zod";

import { zRowRevision } from "../../shared/revision.ts";
import { zProtocolFamily } from "../protocol/protocol.schema.ts";
import { zWorkbookCellArrayInput } from "../workbook/workbook-cells.schema.ts";

// MCP already supplies JSON. Keep the envelopes shallow until the tool checks the work limits.
export const zValidateProtocolJson = z.strictObject({
  family: zProtocolFamily,
  code: z.unknown().nonoptional(),
});

export const zValidateWorkbookDraft = z.strictObject({
  cells: z
    .unknown()
    .refine((value): value is unknown[] => Array.isArray(value), "Expected an array of cells")
    .meta({ type: "array", items: {} }),
});

export const MAX_DRAFT_DIAGNOSTICS = 20;
export const MAX_DIAGNOSTIC_LABEL = 128;

export const zDraftDiagnostic = z.object({
  level: z.enum(["error", "warning"]),
  code: z.string().min(1).max(64),
  cellId: z.string().max(MAX_DIAGNOSTIC_LABEL).optional(),
  field: z.string().max(MAX_DIAGNOSTIC_LABEL).optional(),
  path: z.array(z.union([z.string().max(MAX_DIAGNOSTIC_LABEL), z.int().nonnegative()])).max(16),
  message: z.string().min(1).max(384).describe("What went wrong and how to retry"),
});

export const zDraftValidation = z.object({
  ok: z.boolean(),
  diagnostics: z.array(zDraftDiagnostic).max(MAX_DRAFT_DIAGNOSTICS),
});

export const zAgentWorkbookCells = zWorkbookCellArrayInput.min(1).superRefine((cells, ctx) => {
  const ids = new Set<string>();
  cells.forEach((cell, index) => {
    if (ids.has(cell.id)) {
      ctx.addIssue({
        code: "custom",
        params: { diagnosticCode: "duplicate-cell-id" },
        path: [index, "id"],
        message: "Duplicate cell ID. Give this cell a unique ID and update its references",
      });
    }
    ids.add(cell.id);
    if (cell.type === "output") {
      ctx.addIssue({
        code: "custom",
        params: { diagnosticCode: "run-data" },
        path: [index, "type"],
        message: "Remove output cells from the draft",
      });
    }
    if (cell.type === "question" && (cell.answer !== undefined || cell.isAnswered)) {
      ctx.addIssue({
        code: "custom",
        params: { diagnosticCode: "run-data" },
        path: [index, cell.answer !== undefined ? "answer" : "isAnswered"],
        message: "Remove the answer and clear isAnswered",
      });
    }
    if (cell.type === "branch" && cell.evaluatedPathId !== undefined) {
      ctx.addIssue({
        code: "custom",
        params: { diagnosticCode: "run-data" },
        path: [index, "evaluatedPathId"],
        message: "Remove the evaluated path from the draft",
      });
    }
  });
});

export const zRevision = zRowRevision;

export type DraftDiagnostic = z.infer<typeof zDraftDiagnostic>;
export type DraftValidation = z.infer<typeof zDraftValidation>;
