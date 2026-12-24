import { refusalOf } from "@/hooks/assistant/refusal";
import { assistantStatusKey } from "@/hooks/assistant/useAssistantStatus/useAssistantStatus";
import { assistantThreadKey } from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { orpcClient } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type {
  AssistantPage,
  AssistantStatus,
  AssistantThread,
} from "@repo/api/domains/assistant/assistant.schema";
import { REASON_CODES } from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

const ANSWER_WITHIN_MS = 15_000;
const REPEATS = 2;
const REQUEST_TIMEOUT = 408;

export interface Question {
  threadId: string;
  turnId: string;
  question: string;
  /** The page it is about, as it was when Send was pressed. */
  page: AssistantPage | undefined;
}

/** Whether the server decided on the request. Otherwise it may or may not hold the question. */
export function isRefusal(error: unknown): boolean {
  const status = getOpenAPIError(error)?.status;
  return status !== undefined && status < 500 && status !== REQUEST_TIMEOUT;
}

/** Today's limit as a refusal tells it. */
export const refusedLimit = (error: unknown) =>
  REASON_CODES.ASSISTANT_DAILY_LIMIT.safeParse(parseApiError(error)?.details).data;

/** The status as a refusal leaves it, until it has been read again. */
function withRefusal(status: AssistantStatus, error: unknown): AssistantStatus {
  const refusal = refusalOf(error);
  if (refusal === "paused") return { ...status, isPaused: true };
  if (refusal !== "limit") return status;
  return {
    ...status,
    questionsLeft: 0,
    resetsAt: refusedLimit(error)?.resetsAt ?? status.resetsAt,
  };
}

/** Sends a question, and sends it again with the same ids when no answer came back. */
export function useAskQuestion(userId: string) {
  const queryClient = useQueryClient();
  const lifetime = useRef<AbortController>(null);

  // A repeat after this panel is gone could go out as the next person to sign in.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  return useMutation({
    mutationFn: async ({ threadId, turnId, question, page }: Question) => {
      const panel = lifetime.current?.signal;
      panel?.throwIfAborted();
      const sending = new AbortController();
      const stop = () => sending.abort();
      const timer = setTimeout(stop, ANSWER_WITHIN_MS);
      panel?.addEventListener("abort", stop);
      try {
        return await orpcClient.assistant.sendQuestion(
          { id: threadId, turnId, question, page },
          { signal: sending.signal },
        );
      } finally {
        clearTimeout(timer);
        panel?.removeEventListener("abort", stop);
      }
    },
    retry: (failures, error) => failures < REPEATS && !isRefusal(error),
    // Offline, the default would hold the question back and send it at some later moment.
    networkMode: "always",
    // The panel says what went wrong beside the question.
    meta: { errorToast: false },
    onSuccess: (turn, { threadId, question }) => {
      queryClient.setQueryData<AssistantThread>(assistantThreadKey(threadId, userId), (thread) => ({
        // The server's own title follows with the next read.
        ...(thread ?? {
          id: threadId,
          title: question,
          lastUsedAt: turn.createdAt,
          isWaitingForYes: false,
          didLastAnswerFail: false,
          feedback: null,
        }),
        turns: [...(thread?.turns ?? []).filter(({ id }) => id !== turn.id), turn],
      }));
    },
    onSettled: async (_turn, error, { threadId }) => {
      const thread = queryClient.invalidateQueries({
        queryKey: assistantThreadKey(threadId, userId),
      });
      const statusKey = assistantStatusKey(userId);
      // A status asked for before the question knows nothing of the refusal.
      await queryClient.cancelQueries({ queryKey: statusKey });
      queryClient.setQueryData<AssistantStatus>(
        statusKey,
        (status) => status && withRefusal(status, error),
      );
      void queryClient.invalidateQueries({ queryKey: statusKey });
      // Whether the other answer still runs decides what the panel says about this one.
      if (refusalOf(error) === "running") await thread;
    },
  });
}
