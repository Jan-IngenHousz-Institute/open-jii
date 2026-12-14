import { z } from "zod";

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
