import { isOutcomeUnknown } from "@/hooks/assistant/refusal";
import { assistantMemoriesKey } from "@/hooks/assistant/useAssistantMemories/useAssistantMemories";
import { isNotFound } from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { orpc, orpcClient } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";

import type { zAssistantMemoryIdPathParam } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** `useAssistantMemories` leaves the item out from the start, and shows it again if this fails. */
export function useDeleteMemory(userId: string) {
  const queryClient = useQueryClient();
  const { t } = useTranslation("assistant");

  return useMutation({
    mutationKey: orpc.assistant.deleteMemory.mutationKey(),
    mutationFn: async (input: z.input<typeof zAssistantMemoryIdPathParam>) => {
      try {
        await orpcClient.assistant.deleteMemory(input);
      } catch (error) {
        // Another tab was first.
        if (!isNotFound(error)) throw error;
      }
    },
    // What is gone stays out also when the list cannot be read again.
    gcTime: Infinity,
    // Offline, the default would keep the item hidden and delete it at some later moment.
    networkMode: "always",
    meta: { errorToast: false },
    onError: (error) =>
      toast({
        title: t(isOutcomeUnknown(error) ? "memory.notCertain" : "memory.notDeleted"),
        variant: "destructive",
      }),
    // The item stays out until this read is done, which knows whether it is gone.
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantMemoriesKey(userId) }),
  });
}
