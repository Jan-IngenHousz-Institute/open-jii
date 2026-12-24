import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { AssistantThreadSummary } from "@repo/api/domains/assistant/assistant.schema";
import type { PaginatedList } from "@repo/api/shared/listing";

const pages = { input: (page: number) => ({ page }), initialPageParam: 1 };

export const assistantThreadsKey = (userId: string) =>
  withPrincipal(orpc.assistant.listThreads.infiniteKey(pages), userId);

/** Changes the chats of every page that was read. */
export function updateThreads(
  queryClient: QueryClient,
  userId: string,
  change: (threads: AssistantThreadSummary[]) => AssistantThreadSummary[],
) {
  queryClient.setQueryData<InfiniteData<PaginatedList<AssistantThreadSummary>>>(
    assistantThreadsKey(userId),
    (list) =>
      list && {
        ...list,
        pages: list.pages.map((page) => ({ ...page, items: change(page.items) })),
      },
  );
}

/** The person's chats, last used first. */
export function useAssistantThreads(userId: string) {
  const list = useInfiniteQuery(
    orpc.assistant.listThreads.infiniteOptions({
      ...pages,
      queryKey: assistantThreadsKey(userId),
      getNextPageParam: ({ page, totalPages }) => (page < totalPages ? page + 1 : undefined),
      // Every question moves a chat to the top.
      staleTime: 0,
      retry: shouldRetryQuery,
    }),
  );
  const read = list.data?.pages.flatMap(({ items }) => items) ?? [];
  // A chat that moved between two reads can stand on both pages.
  const threads = [...new Map(read.map((thread) => [thread.id, thread])).values()];
  /** One that moved up between two reads can stand on none, so the last page reads all again. */
  const fetchMore = async () => {
    const { hasNextPage } = await list.fetchNextPage();
    if (!hasNextPage) await list.refetch();
  };
  return { ...list, threads, fetchMore };
}
