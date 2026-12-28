import {
  assistantThreadKey,
  updateRunningTurn,
} from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export function useStopAnswer(userId: string) {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.assistant.stopTurn.mutationOptions({
      // The panel says it, in the researcher's language.
      meta: { errorToast: false },
      onSuccess: (stopped, { id }) =>
        updateRunningTurn(queryClient, assistantThreadKey(id, userId), stopped.id, stopped),
    }),
  );
}
