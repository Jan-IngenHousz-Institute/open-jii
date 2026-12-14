import { z } from "zod";

import { zInlineMacroExecutionRequestBody } from "../macro/macro.schema.ts";

export const zAgentMacroCode = zInlineMacroExecutionRequestBody.shape.code.refine((encoded) => {
  try {
    const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    );
    return !/\p{Cf}/u.test(source);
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
  outcome: z.enum(["pending", "succeeded", "failed"]),
  targetKind: z.enum([
    "protocol",
    "macro",
    "workbook",
    "experiment",
    "metadata",
    "location",
    "dashboard",
    "visualization",
    "flow",
    "annotation",
    "export",
    "grant",
    "invitation",
    "join_code",
    "join_request",
    "organization",
    "team",
    "device_group",
    "device",
  ]),
  targetId: z.guid().nullable(),
  targetName: z.string().optional(),
  beforeRevision: z.string().min(1).nullable(),
  afterRevision: z.string().min(1).nullable(),
  createdAt: z.iso.datetime(),
  requestId: z.string().min(1),
});

export type AgentWrite = z.infer<typeof zAgentWrite>;
