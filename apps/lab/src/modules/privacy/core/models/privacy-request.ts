import { z } from "zod";
export const privacyRequestInput = z.object({
  kind: z.enum(["closure", "erasure"]),
  note: z.string().trim().max(2000).default(""),
});
export const privacyDecisionInput = z.object({
  id: z.uuid(),
  decision: z.enum(["close", "approveErasure", "retain"]),
  reason: z.string().trim().min(10).max(2000),
  reviewAt: z.iso.datetime().optional(),
  reviewed: z.literal(true),
});
