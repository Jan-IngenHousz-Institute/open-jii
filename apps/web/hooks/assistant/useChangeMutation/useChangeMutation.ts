import {
  assistantChangesKey,
  storeChanges,
} from "@/hooks/assistant/useAssistantChange/useAssistantChange";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";

import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";

interface ChangeRequest<TInput, TResult> {
  threadId: string;
  userId: string;
  /** The change or the turn. One request at a time is sent for it. */
  id: string;
  send: (input: TInput) => Promise<TResult>;
  changesIn: (result: TResult) => AssistantChange[];
}

/** Sends what the researcher decided about changes, and shows on every card what came of it. */
export function useChangeMutation<TInput, TResult>(request: ChangeRequest<TInput, TResult>) {
  const { threadId, userId, id, send, changesIn } = request;
  const queryClient = useQueryClient();
  const mutationKey = ["assistant-change", id];
  // Asked of the cache, because a card that comes back does not know what it sent before.
  const isSending = useIsMutating({ mutationKey }) > 0;

  const mutation = useMutation({
    mutationKey,
    mutationFn: send,
    // Offline, the default would send it at some later moment.
    networkMode: "always",
    // The card says what went wrong.
    meta: { errorToast: false },
    onSuccess: (result) => storeChanges(queryClient, threadId, userId, changesIn(result)),
    // Every card, because one change can end another one of the same item or make room for its undo.
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantChangesKey(threadId) }),
  });
  return {
    ...mutation,
    isSending,
    mutate: (input: TInput) => {
      // A second click can come before the button is drawn as disabled.
      if (queryClient.isMutating({ mutationKey }) === 0) mutation.mutate(input);
    },
  };
}
