import { z } from "zod";

import { zInlineMacroExecutionRequestBody } from "../macro/macro.schema.ts";

export const zAgentMacroCode = zInlineMacroExecutionRequestBody.shape.code.refine((encoded) => {
  try {
    const source = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    return !/[\p{Bidi_Control}\u200B-\u200D\u2060\uFEFF]/u.test(source);
  } catch {
    return false;
  }
}, "Remove bidirectional controls and invisible formatting characters from the macro source.");

export const zAgentWrite = z.strictObject({
  id: z.guid(),
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  userId: z.guid(),
  operation: z.string().min(1),
  targetKind: z.enum(["protocol", "macro", "workbook", "workbook_version", "experiment"]),
  targetId: z.guid(),
  targetName: z.string().optional(),
  beforeRevision: z.string().min(1).nullable(),
  afterRevision: z.string().min(1),
  createdAt: z.iso.datetime(),
  requestId: z.string().min(1),
});

export type AgentWrite = z.infer<typeof zAgentWrite>;
