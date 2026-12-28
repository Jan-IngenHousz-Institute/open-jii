import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { useQuery } from "@tanstack/react-query";

const RECHECK_MS = 60_000;

export const assistantStatusKey = (userId: string) =>
  withPrincipal(orpc.assistant.getStatus.queryKey({ input: {} }), userId);

/**
 * What is left of today's questions. While none can be asked it is read again and again: a pause
 * ends at any time, and a question that failed is given back, also one of another chat. So it is
 * while it could not be read, since a refusal may then be all that is known.
 */
export function useAssistantStatus(userId: string, isOpen: boolean) {
  return useQuery(
    orpc.assistant.getStatus.queryOptions({
      input: {},
      queryKey: assistantStatusKey(userId),
      enabled: isOpen,
      retry: shouldRetryQuery,
      refetchInterval: ({ state: { data } }) =>
        !data || data.isPaused || data.questionsLeft === 0 ? RECHECK_MS : false,
    }),
  );
}
