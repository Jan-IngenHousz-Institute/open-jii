import { assistantMemoriesKey } from "@/hooks/assistant/useAssistantMemories/useAssistantMemories";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { AssistantMemoryList } from "@repo/api/domains/assistant/assistant.schema";

export function useDeleteAllMemories(userId: string) {
  const queryClient = useQueryClient();
  const queryKey = assistantMemoriesKey(userId);

  return useMutation(
    orpc.assistant.deleteAllMemories.mutationOptions({
      // Offline, the default would hold the dialog open and delete them at some later moment.
      networkMode: "always",
      // The dialog says what went wrong.
      meta: { errorToast: false },
      onSuccess: () => queryClient.setQueryData<AssistantMemoryList>(queryKey, { items: [] }),
      // After an error too, since they can be gone although the answer got lost.
      onSettled: () => void queryClient.invalidateQueries({ queryKey }),
    }),
  );
}
