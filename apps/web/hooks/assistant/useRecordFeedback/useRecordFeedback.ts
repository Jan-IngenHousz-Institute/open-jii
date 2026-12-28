import { assistantThreadKey } from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { AssistantThread } from "@repo/api/domains/assistant/assistant.schema";

export function useRecordFeedback(userId: string) {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.assistant.recordFeedback.mutationOptions({
      meta: { errorToast: false },
      onSuccess: (feedback, { id }) =>
        queryClient.setQueryData<AssistantThread>(
          assistantThreadKey(id, userId),
          (thread) => thread && { ...thread, feedback },
        ),
    }),
  );
}
