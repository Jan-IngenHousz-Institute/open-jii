import { z } from "zod";
export const accessRequestInput = z.object({
  name: z.string().trim().min(1).max(200),
  organisation: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(2000),
});
export const accessDecisionInput = z.object({
  userId: z.string().min(1),
  decision: z.enum(["approve", "reject", "revoke"]),
  reason: z.string().trim().min(1).max(2000),
});
