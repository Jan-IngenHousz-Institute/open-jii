import { z } from "zod";

import { zMacroExecutionResponse } from "../macro/macro.schema.ts";
import { zJsonValue, zProtocolFamily } from "../protocol/protocol.schema.ts";
import { zWorkbookCellArrayInput } from "../workbook/workbook-cells.schema.ts";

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

export const zRevision = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .describe("Monotonic row revision in decimal");

export const zSourceRevision = z.strictObject({
  id: z.guid(),
  revision: zRevision,
});

export const zMacroRevision = zSourceRevision.extend({
  codeHash: zMacroExecutionResponse.shape.codeHash.unwrap(),
});

export const zAgentWorkbookDraft = z
  .strictObject({
    cells: zWorkbookCellArrayInput.min(1).superRefine((cells, ctx) => {
      const ids = new Set<string>();
      cells.forEach((cell, index) => {
        if (ids.has(cell.id)) {
          ctx.addIssue({ code: "custom", path: [index, "id"], message: "Duplicate cell ID" });
        }
        ids.add(cell.id);
        if (
          cell.type === "output" ||
          (cell.type === "question" && (cell.answer !== undefined || cell.isAnswered)) ||
          (cell.type === "branch" && cell.evaluatedPathId !== undefined)
        ) {
          ctx.addIssue({
            code: "custom",
            path: [index],
            message: "Remove run data from the draft",
          });
        }
      });
    }),
    protocols: z.array(zSourceRevision),
    macros: z.array(zMacroRevision),
  })
  .superRefine(({ cells, protocols, macros }, ctx) => {
    const protocolIds = new Set(
      cells.flatMap((c) => (c.type === "protocol" ? [c.payload.protocolId] : [])),
    );
    const macroIds = new Set(cells.flatMap((c) => (c.type === "macro" ? [c.payload.macroId] : [])));
    if (!protocols.every((p) => protocolIds.delete(p.id)) || protocolIds.size) {
      ctx.addIssue({
        code: "custom",
        path: ["protocols"],
        message: "Supply one revision per referenced protocol",
      });
    }
    if (!macros.every((m) => macroIds.delete(m.id)) || macroIds.size) {
      ctx.addIssue({
        code: "custom",
        path: ["macros"],
        message: "Supply one revision per referenced macro",
      });
    }
  });

export type DraftDiagnostic = z.infer<typeof zDraftDiagnostic>;
export type DraftValidation = z.infer<typeof zDraftValidation>;
export type MacroRevision = z.infer<typeof zMacroRevision>;
export type AgentWorkbookDraft = z.infer<typeof zAgentWorkbookDraft>;
