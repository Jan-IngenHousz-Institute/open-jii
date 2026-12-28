import { z } from "zod";

import { zPaginated } from "../../shared/listing.ts";
import {
  zExperimentAggregationItem,
  zExperimentDataFilter,
  zExperimentDataFlagged,
  zExperimentDataJoin,
  zExperimentDataTable,
  zExperimentGroupByItem,
} from "../experiment/data/experiment-data.schema.ts";
import { zCreateExperimentVisualizationBody } from "../experiment/visualizations/experiment-visualizations.schema.ts";
import { zJsonValue } from "../protocol/protocol.schema.ts";
import { zSearchResultType } from "../search/search.schema.ts";
import { zSharingResourceType } from "../sharing/sharing.schema.ts";

/** Holds marks such as `【2】`, each after the claim that rests on the source with that number. */
const zAssistantTextPart = z.object({ type: z.literal("text"), text: z.string() });

/** One thing the assistant looks at. It says neither what was asked for nor what was found. */
const zAssistantStepPart = z.object({
  type: z.literal("step"),
  /** Counts from 1 within the answer. */
  step: z.int(),
  code: z.enum([
    "search",
    "experiments",
    "experiment",
    "protocol",
    "macro",
    "workbook",
    "item",
    "tables",
    "measurements",
    "docs",
    "papers",
    "library",
    "operations",
    "platform",
    "memory",
    "guide",
    "chart",
  ]),
  /** The guide read in a `guide` step. `version` starts the SHA-256 of the exact text. */
  guide: z.object({ name: z.string(), version: z.string() }).optional(),
  /** Stays at `started` when the answer ended in the middle of the step. */
  state: z.enum(["started", "finished"]),
});

const zAssistantPassage = z.object({
  title: z.string(),
  heading: z.string().nullable(),
  /** Opens the page or article at the heading. */
  url: z.url({ protocol: /^https?$/ }),
  /** Plain text, as stored when the question was asked. */
  passage: z.string(),
});

/** A lasting wish for how to answer, a correction of one, or a way the researcher works. */
export const zAssistantMemoryKind = z.enum(["preference", "correction", "habit"]);

/** What a claim rests on. The backend fills it from what it read, never from the model's text. */
export const zAssistantSource = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("item"),
    itemType: zSearchResultType,
    title: z.string(),
    /** Within the platform, such as `/platform/protocols/{id}`. */
    path: z.string(),
  }),
  z.object({
    kind: z.literal("data"),
    /** The experiment's name. */
    title: z.string(),
    path: z.string(),
    table: z.string(),
    filters: z.array(z.object(zExperimentDataFilter.shape)),
    /** The minute that rolling time filters, such as the last 24 hours, counted back from. */
    filterEvaluatedAt: zExperimentDataTable.shape.filterEvaluatedAt.unwrap().nullable(),
    flagged: zExperimentDataFlagged.nullable(),
    /** How readings of a second table were matched to these rows. It holds that table's name. */
    join: zExperimentDataJoin.nullable(),
    /** What openJII calculated, whose results are then the rows. Null for the rows of the table. */
    aggregation: z
      .object({
        groupBy: z.array(z.object(zExperimentGroupByItem.shape)).optional(),
        // Without the alias, which is a name the model makes up.
        functions: z
          .array(z.object(zExperimentAggregationItem.shape).omit({ alias: true }))
          .optional(),
      })
      .nullable(),
    /** Set when the assistant read the distinct values of one column, which are then its rows. */
    column: z.string().nullable(),
    /** The rows the assistant saw. */
    rows: z.int(),
    /** The rows that match the filters. Null for a summary, whose rows are its groups. */
    totalRows: z.int().nullable(),
  }),
  zAssistantPassage.extend({ kind: z.literal("docs") }),
  zAssistantPassage.extend({
    kind: z.literal("paper"),
    authors: z.array(z.string()),
    year: z.int(),
    licence: z.string(),
  }),
  /** Something the researcher asked to remember, as it read when the question was asked. */
  z.object({ kind: z.literal("memory"), id: z.guid(), text: z.string() }),
]);

/** Sent before the first mark or chart with its number. Only sources that one of them names are sent. */
const zAssistantSourcePart = z.object({
  type: z.literal("source"),
  /** Counts from 1 within the answer, in the order they are first named. */
  number: z.int(),
  source: zAssistantSource,
});

/**
 * Where in the answer a change stands. What became of it is read apart, because a proposal is
 * decided, and a change undone, after the answer is saved.
 */
const zAssistantChangePart = z.object({ type: z.literal("change"), changeId: z.guid() });

/**
 * A change to what the assistant remembers. It stays when the item is deleted later, so only the
 * list of memories says whether `id` still exists.
 */
const zAssistantMemoryPart = z.object({
  type: z.literal("memory"),
  action: z.enum(["added", "replaced", "removed"]),
  /** Of the new item, or of the removed one. */
  id: z.guid(),
  kind: zAssistantMemoryKind,
  text: z.string(),
  /** The item that a replacement took away. */
  previousText: z.string().nullable(),
});

/** A chart as it would be saved. It holds no rows: a reader reads them again with today's access. */
export const zAssistantChartPart = z.object({
  type: z.literal("chart"),
  experimentId: z.guid(),
  chart: zCreateExperimentVisualizationBody.safeExtend({
    config: z
      .object({ xAxisTitle: z.string().optional(), yAxisTitle: z.string().optional() })
      .optional(),
  }),
  /** The number of the source it draws. */
  source: z.int(),
});

/** An answer is its parts in the order they were produced, each source before the text it is in. */
export const zAssistantAnswer = z.array(
  z.discriminatedUnion("type", [
    zAssistantTextPart,
    zAssistantStepPart,
    zAssistantSourcePart,
    zAssistantChangePart,
    zAssistantMemoryPart,
    zAssistantChartPart,
  ]),
);

const zAssistantFailureReason = z.enum([
  "provider_error",
  "provider_refused",
  "time_limit",
  "interrupted",
  "answer_too_long",
]);

const zAssistantEnding = z.object({
  state: z.enum(["succeeded", "stopped", "failed"]),
  /** Set on a failed turn only. */
  failureReason: zAssistantFailureReason.nullable(),
});

// Postgres gives ids back in lower case, so a repeated id has to arrive that way too.
const zAssistantId = z.guid().toLowerCase();

/** The page a question is about. */
export const zAssistantPage = z.object({
  type: zSearchResultType.extract(["experiment", "protocol", "macro", "workbook", "dashboard"]),
  id: zAssistantId,
});

export const zAssistantTurn = z.object({
  id: z.guid(),
  question: z.string(),
  page: zAssistantPage.nullable(),
  state: z.enum(["running", ...zAssistantEnding.shape.state.options]),
  failureReason: zAssistantEnding.shape.failureReason,
  /** Whether asking a failed question again can help. */
  canRetry: z.boolean(),
  /** Empty while the turn runs. Its events carry the text until then. */
  answer: zAssistantAnswer,
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

const zAssistantEndEvent = zAssistantEnding.extend({ type: z.literal("end") });

/** One entry of a turn's stored log, which ends with `end`. */
export const zAssistantLogEvent = z.discriminatedUnion("type", [
  zAssistantTextPart,
  zAssistantStepPart,
  zAssistantSourcePart,
  zAssistantChangePart,
  zAssistantMemoryPart,
  zAssistantChartPart,
  zAssistantEndEvent,
]);

/**
 * What a reader of a turn receives. `position` is what `after` takes to continue a broken stream.
 * `answer` is sent when the log is gone and replaces everything drawn so far.
 */
export const zAssistantTurnEvent = z.discriminatedUnion("type", [
  zAssistantTextPart.extend({ position: z.int() }),
  zAssistantStepPart.extend({ position: z.int() }),
  zAssistantSourcePart.extend({ position: z.int() }),
  zAssistantChangePart.extend({ position: z.int() }),
  zAssistantMemoryPart.extend({ position: z.int() }),
  zAssistantChartPart.extend({ position: z.int() }),
  zAssistantEndEvent.extend({ position: z.int(), canRetry: z.boolean() }),
  z.object({ type: z.literal("answer"), answer: zAssistantAnswer }),
  z.object({ type: z.literal("heartbeat") }),
]);

export const ASSISTANT_QUESTION_MAX_LENGTH = 4000;
export const ASSISTANT_TITLE_MAX_LENGTH = 120;
export const ASSISTANT_IMPROVEMENT_MAX_LENGTH = 1000;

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
  isWaitingForYes: z.boolean(),
  didLastAnswerFail: z.boolean(),
});

export const zAssistantThreadList = zPaginated(zAssistantThreadSummary);

export const zAssistantThread = zAssistantThreadSummary.extend({
  feedback: zAssistantFeedback.nullable(),
  turns: z.array(zAssistantTurn),
});

const zAssistantInputText = z
  .string()
  .trim()
  .min(1)
  .refine((text) => !text.includes("\u0000"), "Text cannot hold a NUL character");

export const zAssistantThreadIdPathParam = z.object({ id: zAssistantId });

export const zRenameAssistantThreadInput = zAssistantThreadIdPathParam.extend({
  title: zAssistantInputText.max(ASSISTANT_TITLE_MAX_LENGTH),
});

export const zRecordAssistantFeedbackInput = zAssistantThreadIdPathParam
  .extend({
    answer: zAssistantFeedbackAnswer,
    improvement: zAssistantInputText.max(ASSISTANT_IMPROVEMENT_MAX_LENGTH).optional(),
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
  page: zAssistantPage.optional(),
});

export const zAssistantTurnPathParams = zAssistantThreadIdPathParam.extend({
  turnId: zAssistantId,
});

const zAssistantChangeState = z.enum([
  "waiting",
  "rejected",
  "expired",
  "running",
  "done",
  /** Saved for some of the things it names. */
  "partial",
  /** Nothing was saved. */
  "failed",
  /** Nobody can say whether it was saved. It is never sent again by itself. */
  "unknown",
  "undone",
]);

/** Why a change expired early or failed. Any other refusal is `refused`. */
const zAssistantChangeProblem = z.enum([
  "changed_since",
  /** Also when the item is gone, which nobody without access may tell apart. */
  "no_access",
  "refused",
  /** The researcher asked for the same change again, and the newer card took its place. */
  "asked_again",
]);

/** Why a change waits although changes run straight away: what the check before it found. */
export const zAssistantStopReason = z.enum([
  "not_asked",
  "other_item",
  "other_value",
  "more_than_asked",
  "unclear",
  /** The check was too slow, failed, or the change is too long for it. */
  "unchecked",
]);

/** Everything with access rules of its own, and the parts of an experiment with a revision. */
export const zAssistantItemType = z.enum([
  ...zSharingResourceType.options,
  "dashboard",
  "visualization",
  "flow",
]);
export type AssistantItemType = z.infer<typeof zAssistantItemType>;

/** The kinds of change that a card has words of its own for. */
const zAssistantChangeKind = z.enum([
  /** Takes away a thing that somebody made, with all it holds. */
  "delete",
  "visibility",
  /** Gives a person, a team or an organization access. */
  "share",
  "other",
]);

/** Why a saved change cannot be undone, known before anybody tries. */
const zAssistantUndoReason = z.enum(["changed_since", "no_access", "new_item"]);

/** One change the assistant made or proposed. Only the owner of its thread can read it. */
export const zAssistantChange = z.object({
  id: z.guid(),
  turnId: z.guid(),
  /** Such as `protocols.updateProtocol`. */
  operation: z.string(),
  kind: zAssistantChangeKind,
  /** What the operation does, such as "Update protocol". Always in English. */
  description: z.string(),
  state: zAssistantChangeState,
  problem: zAssistantChangeProblem.nullable(),
  /**
   * Set when changes run straight away and this one did not, because the researcher did not clearly
   * ask for it in the chat. It stays after they decide.
   */
  stopped: z
    .object({
      reason: zAssistantStopReason,
      /** Written by the model for the researcher, so show it as plain text. */
      sentence: z.string().nullable(),
    })
    .nullable(),
  /**
   * What it changes. Null when the operation names no item with access rules. For something new it
   * is what that goes into, or null, until it exists. Also in `done` when the reply was lost: it was saved then, but only the
   * researcher's own list shows which item it is.
   */
  item: z
    .object({
      type: zAssistantItemType,
      title: z.string(),
      /** The name of the experiment that a dashboard or a visualization is in, if they can see it. */
      experiment: z.string().nullable(),
      path: z.string(),
    })
    .nullable(),
  /**
   * Everything that is sent, apart from what names the item. Something new for which nobody chose an
   * organization has `organizationId` null here, because it goes to the personal workspace.
   */
  fields: z.array(
    z.object({
      name: z.string(),
      /** Left out when there is no earlier value to show. */
      before: zJsonValue.optional(),
      after: zJsonValue,
    }),
  ),
  /** What people call the ids in `fields`, such as the person who gets access. */
  names: z.record(z.guid(), z.string()),
  /** Send it back with a yes, so the yes counts for what was shown. */
  inputDigest: z.string(),
  /** Only while it waits. */
  expiresAt: z.iso.datetime().nullable(),
  /** When a new private experiment becomes public by itself. */
  publicAt: z.iso.datetime().nullable(),
  /**
   * `available` only for edits of an item with a revision and for links between a protocol and a
   * macro. `changed_since` when that would take back somebody else's work, and `no_access` also when
   * the item is gone. `never` also when it is not known what this change made, or when it would open
   * an experiment to everyone at once.
   */
  undo: z.enum(["available", "never", ...zAssistantUndoReason.options]),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

/** `refusal` says why the change stays. An undo that was already made is no refusal. */
export const zAssistantUndo = z.object({
  change: zAssistantChange,
  refusal: z.enum(["name_taken", "cannot_undo", ...zAssistantUndoReason.options]).nullable(),
});

/** In the order they were undone, so the last change comes first. */
export const zAssistantUndoList = z.array(zAssistantUndo);

export const zAssistantChangePathParams = zAssistantThreadIdPathParam.extend({
  changeId: zAssistantId,
});

export const zApplyAssistantChangeInput = zAssistantChangePathParams.extend({
  inputDigest: z.string().max(128),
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
  /** False while openJII takes no changes from any assistant. `allowChanges` has no effect then. */
  canMakeChanges: z.boolean(),
});

export const zAssistantPreferences = z.object({
  /** Whether the assistant's changes run without asking the researcher first. */
  allowChanges: z.boolean(),
});

export const zAssistantMemory = z.object({
  id: z.guid(),
  kind: zAssistantMemoryKind,
  /** The researcher's own words. */
  text: z.string(),
  /** Where it was said. Null once that thread is deleted. */
  thread: z.object({ id: z.guid(), title: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});

/** Everything the assistant remembers, newest first. */
export const zAssistantMemoryList = z.object({ items: z.array(zAssistantMemory) });

export const zAssistantMemoryIdPathParam = z.object({ id: zAssistantId });

export type AssistantAnswer = z.infer<typeof zAssistantAnswer>;
export type AssistantChange = z.infer<typeof zAssistantChange>;
export type AssistantChangeKind = z.infer<typeof zAssistantChangeKind>;
export type AssistantChangePart = z.infer<typeof zAssistantChangePart>;
export type AssistantChangeProblem = z.infer<typeof zAssistantChangeProblem>;
export type AssistantChangeState = z.infer<typeof zAssistantChangeState>;
export type AssistantChartPart = z.infer<typeof zAssistantChartPart>;
export type AssistantStopReason = z.infer<typeof zAssistantStopReason>;
export type AssistantUndo = z.infer<typeof zAssistantUndo>;
export type AssistantEnding = z.infer<typeof zAssistantEnding>;
export type AssistantFailureReason = z.infer<typeof zAssistantFailureReason>;
export type AssistantMemory = z.infer<typeof zAssistantMemory>;
export type AssistantMemoryKind = z.infer<typeof zAssistantMemoryKind>;
export type AssistantMemoryList = z.infer<typeof zAssistantMemoryList>;
export type AssistantMemoryPart = z.infer<typeof zAssistantMemoryPart>;
export type AssistantPage = z.infer<typeof zAssistantPage>;
export type AssistantSource = z.infer<typeof zAssistantSource>;
export type AssistantStepCode = z.infer<typeof zAssistantStepPart>["code"];
export type AssistantStepGuide = NonNullable<z.infer<typeof zAssistantStepPart>["guide"]>;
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
