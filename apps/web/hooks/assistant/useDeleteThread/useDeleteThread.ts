import {
  assistantThreadKey,
  isNotFound,
} from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import {
  assistantThreadsKey,
  updateThreads,
} from "@/hooks/assistant/useAssistantThreads/useAssistantThreads";
import { orpcClient } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** `onDeleted` runs first, so that the panel lets go of the chat before it is gone. */
export function useDeleteThread(userId: string, onDeleted: (id: string) => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await orpcClient.assistant.deleteThread({ id });
      } catch (error) {
        // Another tab was first.
        if (!isNotFound(error)) throw error;
      }
    },
    // Offline, the default would hold the dialog open and delete the chat at some later moment.
    networkMode: "always",
    // The dialog says what went wrong.
    meta: { errorToast: false },
    onSuccess: (_, id) => {
      onDeleted(id);
      updateThreads(queryClient, userId, (threads) => threads.filter((thread) => thread.id !== id));
      queryClient.removeQueries({ queryKey: assistantThreadKey(id, userId) });
      void queryClient.invalidateQueries({ queryKey: assistantThreadsKey(userId) });
    },
  });
}
