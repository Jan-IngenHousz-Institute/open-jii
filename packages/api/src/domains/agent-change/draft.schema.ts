import { z } from "zod";

import { zRowRevision } from "../../shared/revision.ts";
import { sanitizeQuestionLabel } from "../../transforms/label-sanitization.ts";
import { zProtocolFamily } from "../protocol/protocol.schema.ts";
import { zWorkbookCell } from "../workbook/workbook-cells.schema.ts";
import type { WorkbookCell } from "../workbook/workbook-cells.schema.ts";

// Keep the JSON envelopes shallow until the route checks the draft size and depth.
export const zValidateProtocolJson = z.strictObject({
  family: zProtocolFamily,
  code: z.unknown().nonoptional(),
});

export const zValidateWorkbookDraft = z.strictObject({
  cells: z
    .unknown()
    .refine((value): value is unknown[] => Array.isArray(value), "Expected an array of cells")
    .nonoptional()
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

const cellByType = z.discriminatedUnion("type", zWorkbookCell.options);

export const zAgentWorkbookCells = z
  .array(z.unknown())
  .min(1)
  .transform((cells, ctx) => {
    const valid: WorkbookCell[] = [];
    const names = new Set<string>();
    const ids = new Set<string>();
    cells.forEach((cell, index) => {
      const parsed = cellByType.safeParse(cell);
      if (parsed.success) {
        valid.push(parsed.data);
      } else {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({ ...issue, path: [index, ...issue.path] });
        }
      }

      if (!cell || typeof cell !== "object" || !("id" in cell) || typeof cell.id !== "string")
        return;
      if (ids.has(cell.id)) {
        ctx.addIssue({
          code: "custom",
          params: { diagnosticCode: "duplicate-cell-id" },
          path: [index, "id"],
          message: "Duplicate cell ID. Give this cell a unique ID and update its references",
        });
      }
      ids.add(cell.id);
      if (!("type" in cell)) return;
      if (
        cell.type === "question" &&
        "name" in cell &&
        typeof cell.name === "string" &&
        cell.name.length <= 64
      ) {
        const name = sanitizeQuestionLabel(cell.name);
        if (names.has(name)) {
          ctx.addIssue({
            code: "custom",
            params: { diagnosticCode: "duplicate-question-name" },
            path: [index, "name"],
            message: "Question names must be unique after normalization. Choose a different name",
          });
        }
        names.add(name);
      }
      if (cell.type === "output") {
        ctx.addIssue({
          code: "custom",
          params: { diagnosticCode: "run-data" },
          path: [index, "type"],
          message: "Remove output cells from the draft",
        });
      }
      if (
        cell.type === "question" &&
        ("answer" in cell || ("isAnswered" in cell && cell.isAnswered === true))
      ) {
        ctx.addIssue({
          code: "custom",
          params: { diagnosticCode: "run-data" },
          path: [index, "answer" in cell ? "answer" : "isAnswered"],
          message: "Remove the answer and clear isAnswered",
        });
      }
      if (cell.type === "branch" && "evaluatedPathId" in cell) {
        ctx.addIssue({
          code: "custom",
          params: { diagnosticCode: "run-data" },
          path: [index, "evaluatedPathId"],
          message: "Remove the evaluated path from the draft",
        });
      }
    });
    return valid;
  });

export const zRevision = zRowRevision;

export type DraftDiagnostic = z.infer<typeof zDraftDiagnostic>;
export type DraftValidation = z.infer<typeof zDraftValidation>;
