import { z } from "zod";

import { zPaginated } from "../../shared/listing.ts";

const zAssistantTextPart = z.object({ type: z.literal("text"), text: z.string() });

/** An answer is its parts in the order they were produced. */
export const zAssistantAnswer = z.array(z.discriminatedUnion("type", [zAssistantTextPart]));

const zAssistantFailureReason = z.enum([
  "provider_error",
  "provider_refused",
  "time_limit",
  "session_ended",
  "interrupted",
  "answer_too_long",
]);

const zAssistantEnding = z.object({
  state: z.enum(["succeeded", "stopped", "failed"]),
  /** Set on a failed turn only. */
  failureReason: zAssistantFailureReason.nullable(),
});

export const zAssistantTurn = z.object({
  id: z.guid(),
  question: z.string(),
  state: z.enum(["running", ...zAssistantEnding.shape.state.options]),
  failureReason: zAssistantEnding.shape.failureReason,
  /** Whether asking a failed question again can help. */
  canRetry: z.boolean(),
  /** Empty while the turn runs. Its events carry the text until then. */
  answer: zAssistantAnswer,
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

const zAssistantTextEvent = z.object({ type: z.literal("text"), text: z.string() });
const zAssistantEndEvent = zAssistantEnding.extend({ type: z.literal("end") });

/** One entry of a turn's stored log, which ends with `end`. */
export const zAssistantLogEvent = z.discriminatedUnion("type", [
  zAssistantTextEvent,
  zAssistantEndEvent,
]);

/**
 * What a reader of a turn receives. `position` is what `after` takes to continue a broken stream.
 * `answer` is sent when the log is gone and replaces everything drawn so far.
 */
export const zAssistantTurnEvent = z.discriminatedUnion("type", [
  zAssistantTextEvent.extend({ position: z.int() }),
  zAssistantEndEvent.extend({ position: z.int(), canRetry: z.boolean() }),
  z.object({ type: z.literal("answer"), answer: zAssistantAnswer }),
  z.object({ type: z.literal("heartbeat") }),
]);

export const ASSISTANT_QUESTION_MAX_LENGTH = 4000;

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

// Postgres gives ids back in lower case, so a repeated id has to arrive that way too.
const zAssistantId = z.guid().toLowerCase();

const zAssistantInputText = z
  .string()
  .trim()
  .min(1)
  .refine((text) => !text.includes("\u0000"), "Text cannot hold a NUL character");

export const zAssistantThreadIdPathParam = z.object({ id: zAssistantId });

export const zRenameAssistantThreadInput = zAssistantThreadIdPathParam.extend({
  title: zAssistantInputText.max(120),
});

export const zRecordAssistantFeedbackInput = zAssistantThreadIdPathParam
  .extend({
    answer: zAssistantFeedbackAnswer,
    improvement: zAssistantInputText.max(1000).optional(),
  })
  .refine(({ answer, improvement }) => answer !== "dismissed" || improvement === undefined, {
    path: ["improvement"],
    message: "Improvement text needs a yes or no answer",
  });

export const zSendAssistantQuestionInput = zAssistantThreadIdPathParam.extend({
  /** Chosen by the sender, so sending the same question again after a lost reply asks it once. */
  turnId: zAssistantId,
  /** At most ASSISTANT_QUESTION_MAX_LENGTH characters, refused with a reason code. */
  question: zAssistantInputText,
});

export const zAssistantTurnPathParams = zAssistantThreadIdPathParam.extend({
  turnId: zAssistantId,
});

// What a position is stored as.
const POSITION_MAX = 2 ** 31 - 1;

export const zWatchAssistantTurnInput = zAssistantTurnPathParams.extend({
  after: z.coerce
    .number()
    .int()
    .min(0)
    .max(POSITION_MAX)
    .default(0)
    .describe("Position of the last event received"),
});

export const zAssistantStatus = z.object({
  isPaused: z.boolean(),
  dailyQuestions: z.int(),
  questionsLeft: z.int(),
  resetsAt: z.iso.datetime(),
});

export const zAssistantPreferences = z.object({
  /** Whether the assistant's changes run without asking the researcher first. */
  allowChanges: z.boolean(),
});

export type AssistantAnswer = z.infer<typeof zAssistantAnswer>;
export type AssistantEnding = z.infer<typeof zAssistantEnding>;
export type AssistantFailureReason = z.infer<typeof zAssistantFailureReason>;
export type AssistantLogEvent = z.infer<typeof zAssistantLogEvent>;
export type AssistantStatus = z.infer<typeof zAssistantStatus>;
export type AssistantTurn = z.infer<typeof zAssistantTurn>;
export type AssistantTurnEvent = z.infer<typeof zAssistantTurnEvent>;
export type SendAssistantQuestionInput = z.infer<typeof zSendAssistantQuestionInput>;
export type AssistantFeedback = z.infer<typeof zAssistantFeedback>;
export type AssistantPreferences = z.infer<typeof zAssistantPreferences>;
export type AssistantThread = z.infer<typeof zAssistantThread>;
export type AssistantThreadSummary = z.infer<typeof zAssistantThreadSummary>;
export type RecordAssistantFeedbackInput = z.infer<typeof zRecordAssistantFeedbackInput>;
