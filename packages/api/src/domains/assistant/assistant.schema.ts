import { z } from "zod";

import { zPaginated } from "../../shared/listing.ts";

const zAssistantTextPart = z.object({ type: z.literal("text"), text: z.string() });

/** An answer is its parts in the order they were produced. */
export const zAssistantAnswer = z.array(z.discriminatedUnion("type", [zAssistantTextPart]));

const zAssistantTurn = z.object({
  id: z.guid(),
  question: z.string(),
  state: z.enum(["running", "succeeded", "stopped", "failed"]),
  /** Set on a failed turn only. */
  failureReason: z
    .enum(["provider_error", "time_limit", "session_ended", "interrupted", "answer_too_long"])
    .nullable(),
  answer: zAssistantAnswer,
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

const zAssistantFeedbackAnswer = z.enum(["yes", "no", "dismissed"]);

/** The one answer a thread keeps to "Was this helpful?". */
export const zAssistantFeedback = z.object({
  answer: zAssistantFeedbackAnswer,
  improvement: z.string().nullable(),
  answeredAt: z.iso.datetime(),
});

export const zAssistantThreadSummary = z.object({
  id: z.guid(),
  title: z.string(),
  lastUsedAt: z.iso.datetime(),
});

export const zAssistantThreadList = zPaginated(zAssistantThreadSummary);

export const zAssistantThread = zAssistantThreadSummary.extend({
  feedback: zAssistantFeedback.nullable(),
  turns: z.array(zAssistantTurn),
});

export const zAssistantThreadIdPathParam = z.object({ id: z.guid() });

export const zRenameAssistantThreadInput = zAssistantThreadIdPathParam.extend({
  title: z.string().trim().min(1).max(120),
});

export const zRecordAssistantFeedbackInput = zAssistantThreadIdPathParam
  .extend({
    answer: zAssistantFeedbackAnswer,
    improvement: z.string().trim().min(1).max(1000).optional(),
  })
  .refine(({ answer, improvement }) => answer !== "dismissed" || improvement === undefined, {
    path: ["improvement"],
    message: "Improvement text needs a yes or no answer",
  });

export const zAssistantPreferences = z.object({
  /** Whether the assistant's changes run without asking the researcher first. */
  allowChanges: z.boolean(),
});

export type AssistantFeedback = z.infer<typeof zAssistantFeedback>;
export type AssistantPreferences = z.infer<typeof zAssistantPreferences>;
export type AssistantThread = z.infer<typeof zAssistantThread>;
export type AssistantThreadSummary = z.infer<typeof zAssistantThreadSummary>;
export type RecordAssistantFeedbackInput = z.infer<typeof zRecordAssistantFeedbackInput>;
