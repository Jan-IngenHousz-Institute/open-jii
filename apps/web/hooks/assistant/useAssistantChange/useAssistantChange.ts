import { isWritten } from "@/hooks/assistant/change-outcome";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc, orpcClient } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type {
  AssistantAnswer,
  AssistantChange,
} from "@repo/api/domains/assistant/assistant.schema";

const RUNNING_RECHECK_MS = 1_000;

/** Every change of one chat. */
export const assistantChangesKey = (threadId: string) =>
  orpc.assistant.getChange.key({ input: { id: threadId } });

const assistantChangeKey = (threadId: string, changeId: string, userId: string) =>
  withPrincipal(orpc.assistant.getChange.queryKey({ input: { id: threadId, changeId } }), userId);

/** Reads what the open page shows again, because any part of it can be what the assistant changed. */
function refreshPage(queryClient: QueryClient) {
  const isAssistant = (key: unknown) => Array.isArray(key) && key[0] === "assistant";
  void queryClient.invalidateQueries({ predicate: ({ queryKey }) => !isAssistant(queryKey[0]) });
}

/** One change of a chat. Reads the open page again when the change turns out to be written. */
export const assistantChangeQuery = (
  queryClient: QueryClient,
  threadId: string,
  changeId: string,
  userId: string,
) => {
  const queryKey = assistantChangeKey(threadId, changeId, userId);
  return queryOptions({
    queryKey,
    queryFn: async () => {
      const change = await orpcClient.assistant.getChange({ id: threadId, changeId });
      const known = queryClient.getQueryData<AssistantChange>(queryKey);
      if (known && known.state !== change.state && isWritten(change.state)) {
        refreshPage(queryClient);
      }
      return change;
    },
    // Another tab, or somebody who edits the item, can end it at any moment.
    staleTime: 0,
    retry: shouldRetryQuery,
    refetchInterval: ({ state: { data } }) => {
      if (data?.state === "running") return RUNNING_RECHECK_MS;
      if (!data?.expiresAt) return false;
      return Math.max(new Date(data.expiresAt).getTime() - Date.now(), RUNNING_RECHECK_MS);
    },
  });
};

/** Keeps what the server answered to a yes, a no or an undo, whether or not a card still shows it. */
export function storeChanges(
  queryClient: QueryClient,
  threadId: string,
  userId: string,
  changes: AssistantChange[],
) {
  let hasNews = false;
  for (const change of changes) {
    const queryKey = assistantChangeKey(threadId, change.id, userId);
    const known = queryClient.getQueryData<AssistantChange>(queryKey);
    hasNews ||= known?.state !== change.state && isWritten(change.state);
    queryClient.setQueryData(queryKey, change);
  }
  if (hasNews) refreshPage(queryClient);
}

/** Reads a change that the running answer just made or proposed. */
export async function readNewChange(
  queryClient: QueryClient,
  threadId: string,
  changeId: string,
  userId: string,
) {
  const query = assistantChangeQuery(queryClient, threadId, changeId, userId);
  const change = await queryClient.fetchQuery(query).catch(() => null);
  if (change && isWritten(change.state)) refreshPage(queryClient);
}

/** Reads the open page again, unless each change of the answer is known to have written nothing. */
export function refreshAfterAnswer(
  queryClient: QueryClient,
  threadId: string,
  answer: AssistantAnswer,
  userId: string,
) {
  const mayHaveWritten = answer.some((part) => {
    if (part.type !== "change") return false;
    const queryKey = assistantChangeKey(threadId, part.changeId, userId);
    const known = queryClient.getQueryData<AssistantChange>(queryKey);
    return !known || known.state === "running" || isWritten(known.state);
  });
  if (mayHaveWritten) refreshPage(queryClient);
}

/** One change of a chat, as the server knows it now. */
export function useAssistantChange(threadId: string, changeId: string, userId: string) {
  return useQuery(assistantChangeQuery(useQueryClient(), threadId, changeId, userId));
}
