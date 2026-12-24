import { assistantThreadKey } from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import {
  assistantThreadsKey,
  updateThreads,
} from "@/hooks/assistant/useAssistantThreads/useAssistantThreads";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { AssistantThread } from "@repo/api/domains/assistant/assistant.schema";

export function useRenameThread(userId: string) {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.assistant.renameThread.mutationOptions({
      // Offline, the default would hold the dialog open and rename the chat at some later moment.
      networkMode: "always",
      // The dialog says what went wrong.
      meta: { errorToast: false },
      onSuccess: ({ id, title }) => {
        updateThreads(queryClient, userId, (threads) =>
          threads.map((thread) => (thread.id === id ? { ...thread, title } : thread)),
        );
        queryClient.setQueryData<AssistantThread>(
          assistantThreadKey(id, userId),
          (thread) => thread && { ...thread, title },
        );
      },
      onSettled: () =>
        void queryClient.invalidateQueries({ queryKey: assistantThreadsKey(userId) }),
    }),
  );
}
