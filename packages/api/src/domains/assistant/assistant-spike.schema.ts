import { z } from "zod";

export const assistantStreamPath = "/assistant-spike/stream";
export const assistantRequest = z.strictObject({
  message: z.string().trim().min(1).max(16000),
  threadId: z.string().trim().min(1).max(128).optional(),
  runtime: z.enum(["nest", "databricks"]).default("nest"),
});
export type AssistantRequest = z.output<typeof assistantRequest>;

export interface AssistantUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}
