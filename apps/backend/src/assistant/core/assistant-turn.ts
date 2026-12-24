import { z } from "zod";

import { zAssistantAnswer } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantAnswer,
  AssistantFailureReason,
  AssistantTurn,
} from "@repo/api/domains/assistant/assistant.schema";
import type { assistantTurns } from "@repo/database";

const RETRY_HELPS: Record<AssistantFailureReason, boolean> = {
  provider_error: true,
  provider_refused: false,
  time_limit: true,
  session_ended: true,
  interrupted: true,
  answer_too_long: false,
};

export const canRetry = (reason: AssistantFailureReason | null) =>
  reason !== null && RETRY_HELPS[reason];

/** During a deploy the newer tasks can save a kind of part this one does not know. It is skipped. */
function readAnswer(stored: unknown): AssistantAnswer {
  return z
    .array(z.unknown())
    .parse(stored)
    .flatMap((part) => {
      const known = zAssistantAnswer.element.safeParse(part);
      return known.success ? [known.data] : [];
    });
}

export type StoredTurn = Pick<
  typeof assistantTurns.$inferSelect,
  | "id"
  | "question"
  | "pageType"
  | "pageId"
  | "state"
  | "failureReason"
  | "answer"
  | "createdAt"
  | "finishedAt"
>;

export const toAssistantTurn = (turn: StoredTurn): AssistantTurn => ({
  id: turn.id,
  question: turn.question,
  page: turn.pageType && turn.pageId ? { type: turn.pageType, id: turn.pageId } : null,
  state: turn.state,
  failureReason: turn.failureReason,
  canRetry: canRetry(turn.failureReason),
  answer: readAnswer(turn.answer),
  createdAt: turn.createdAt.toISOString(),
  finishedAt: turn.finishedAt?.toISOString() ?? null,
});
