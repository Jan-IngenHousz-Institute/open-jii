import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import type { AssistantThread, AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

const REPEATS_WHEN_MISSING = 2;

export const isNotFound = (error: unknown) => getOpenAPIError(error)?.status === 404;

export const assistantThreadKey = (threadId: string, userId: string) =>
  withPrincipal(orpc.assistant.getThread.queryKey({ input: { id: threadId } }), userId);

interface WatchedTurn extends AssistantTurn {
  /** The position of the last event that `answer` holds. */
  after?: number;
}

/** The server only says that a turn runs. What its events have told since then stays. */
function withKnownTurns(known: AssistantThread | undefined, read: AssistantThread) {
  const isBare = ({ state, answer }: AssistantTurn) => state === "running" && answer.length === 0;
  const knownTurn = (turn: AssistantTurn) => known?.turns.find(({ id }) => id === turn.id);
  return {
    ...read,
    turns: read.turns.map((turn) => (isBare(turn) ? (knownTurn(turn) ?? turn) : turn)),
  };
}

/** How much of a turn's answer the cached chat already holds. */
export function watchedSoFar(
  queryClient: QueryClient,
  threadKey: ReturnType<typeof assistantThreadKey>,
  turnId: string,
) {
  const thread = queryClient.getQueryData<AssistantThread>(threadKey);
  const turn: WatchedTurn | undefined = thread?.turns.find(({ id }) => id === turnId);
  return { answer: turn?.answer ?? [], after: turn?.after ?? 0 };
}

/** Changes a running turn of the cached chat. One that is over stays as it is. */
export function updateRunningTurn(
  queryClient: QueryClient,
  threadKey: ReturnType<typeof assistantThreadKey>,
  turnId: string,
  change: Partial<WatchedTurn>,
) {
  queryClient.setQueryData<AssistantThread>(
    threadKey,
    (thread) =>
      thread && {
        ...thread,
        turns: thread.turns.map((turn) =>
          turn.id === turnId && turn.state === "running" ? { ...turn, ...change } : turn,
        ),
      },
  );
}

/**
 * A chat, with the answer that is running as far as it is known. Pass null while there is none, and
 * `isSending` while a question is on its way, since that may be what creates the chat. A chat that
 * was out of sight, as `isShown` tells, is always read anew once it is back.
 */
export function useAssistantThread(
  threadId: string | null,
  userId: string,
  { isSending, isShown }: { isSending: boolean; isShown: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = assistantThreadKey(threadId ?? "", userId);

  // Otherwise the way back would wait for a read that knows nothing of what happened since, such as
  // a question that was accepted or a chat that was renamed or deleted.
  useEffect(() => {
    if (isShown || !threadId) return;
    void queryClient.cancelQueries({ queryKey: assistantThreadKey(threadId, userId) });
  }, [isShown, threadId, userId, queryClient]);

  return useQuery(
    orpc.assistant.getThread.queryOptions({
      input: threadId ? { id: threadId } : skipToken,
      queryKey,
      enabled: ({ state }) => isShown && (!isSending || state.data !== undefined),
      // Another tab can have changed or deleted it.
      staleTime: 0,
      // After a reload the first question can still be on its way.
      retry: (failures, error) =>
        isNotFound(error)
          ? failures < REPEATS_WHEN_MISSING && queryClient.getQueryData(queryKey) === undefined
          : shouldRetryQuery(failures, error),
      refetchOnWindowFocus: ({ state }) => !isNotFound(state.error),
      structuralSharing: (known, read) =>
        withKnownTurns(known as AssistantThread | undefined, read as AssistantThread),
    }),
  );
}
