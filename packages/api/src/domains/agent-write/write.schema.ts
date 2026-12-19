import { z } from "zod";

export const zAgentWrite = z.strictObject({
  id: z.guid(),
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  userId: z.guid(),
  operation: z.string().min(1),
  outcome: z.enum(["pending", "succeeded", "failed", "partial"]),
  createdAt: z.iso.datetime(),
  requestId: z.string().min(1),
});

export type AgentWrite = z.infer<typeof zAgentWrite>;
