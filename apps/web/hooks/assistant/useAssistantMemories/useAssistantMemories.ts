import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { useMutationState, useQuery } from "@tanstack/react-query";
import type { z } from "zod";

import type { zAssistantMemoryIdPathParam } from "@repo/api/domains/assistant/assistant.schema";

export const assistantMemoriesKey = (userId: string) =>
  withPrincipal(orpc.assistant.listMemories.queryKey({ input: {} }), userId);

/** What the assistant remembers of the person, without the items that this tab deletes. */
export function useAssistantMemories(userId: string) {
  const list = useQuery(
    orpc.assistant.listMemories.queryOptions({
      input: {},
      queryKey: assistantMemoriesKey(userId),
      // An answer or another tab can change it at any moment.
      staleTime: 0,
      retry: shouldRetryQuery,
    }),
  );
  const deleted = useMutationState({
    filters: {
      mutationKey: orpc.assistant.deleteMemory.mutationKey(),
      predicate: ({ state: { status } }) => status === "pending" || status === "success",
    },
    select: ({ state }) => (state.variables as z.input<typeof zAssistantMemoryIdPathParam>).id,
  });
  return {
    ...list,
    memories: list.data?.items.filter(({ id }) => !deleted.includes(id)),
    deleted,
  };
}
