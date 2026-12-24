import {
  assistantChangesKey,
  readNewChange,
  refreshAfterAnswer,
} from "@/hooks/assistant/useAssistantChange/useAssistantChange";
import { assistantMemoriesKey } from "@/hooks/assistant/useAssistantMemories/useAssistantMemories";
import { assistantStatusKey } from "@/hooks/assistant/useAssistantStatus/useAssistantStatus";
import {
  assistantThreadKey,
  updateRunningTurn,
  watchedSoFar,
} from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { followStream } from "@/lib/follow-stream";
import { orpcClient } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { withAssistantEvent } from "@repo/api/domains/assistant/assistant-answer";

const RECONNECT_MS = 1_000;

/** Writes what the running turn's events tell into the cached chat. */
export function useWatchAnswer(
  threadId: string | null,
  turnId: string | undefined,
  userId: string,
) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!threadId || !turnId) return;
    const key = assistantThreadKey(threadId, userId);
    const watching = new AbortController();
    // From where it was left, since a replay from the start would take text away again.
    let { answer, after } = watchedSoFar(queryClient, key, turnId);

    void followStream(watching.signal, {
      open: (signal) => orpcClient.assistant.watchTurn({ id: threadId, turnId, after }, { signal }),
      reconnectMs: RECONNECT_MS,
      onEvent: (event) => {
        if ("position" in event) after = event.position;
        if (event.type === "end") {
          const { state, failureReason, canRetry } = event;
          updateRunningTurn(queryClient, key, turnId, { state, failureReason, canRetry });
          void queryClient.invalidateQueries({ queryKey: key });
        } else {
          const next = withAssistantEvent(answer, event);
          if (next === answer) return;
          answer = next;
          updateRunningTurn(queryClient, key, turnId, { answer, after });
          if (event.type === "change") {
            // The new change can have taken the place of a card further up.
            void queryClient.invalidateQueries({ queryKey: assistantChangesKey(threadId) });
            void readNewChange(queryClient, threadId, event.changeId, userId);
          }
          if (event.type === "memory") {
            const list = { queryKey: assistantMemoriesKey(userId) };
            // A first read on its way is not started again otherwise, and may lack the new item.
            void queryClient.cancelQueries(list).then(() => queryClient.invalidateQueries(list));
          }
        }
      },
      onDrop: (isRefused) => {
        if (isRefused) void queryClient.invalidateQueries({ queryKey: key });
      },
    });
    return () => {
      watching.abort();
      // Whichever message ended the turn, a question that failed may have been given back.
      void queryClient.invalidateQueries({ queryKey: assistantStatusKey(userId) });
      const { answer: whole } = watchedSoFar(queryClient, key, turnId);
      refreshAfterAnswer(queryClient, threadId, whole, userId);
    };
  }, [threadId, turnId, userId, queryClient]);
}
