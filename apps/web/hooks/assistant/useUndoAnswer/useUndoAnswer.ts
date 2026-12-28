import { useChangeMutation } from "@/hooks/assistant/useChangeMutation/useChangeMutation";
import { orpcClient } from "@/lib/orpc";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";

/** Undoes every change of one answer that can be undone. */
export function useUndoAnswer(threadId: string, turnId: string, userId: string) {
  return useChangeMutation<void, AssistantUndo[]>({
    ...{ threadId, userId, id: turnId },
    send: () => orpcClient.assistant.undoTurn({ id: threadId, turnId }),
    changesIn: (undone) => undone.map(({ change }) => change),
  });
}
