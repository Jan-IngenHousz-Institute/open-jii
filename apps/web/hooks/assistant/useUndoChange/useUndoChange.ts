import { useChangeMutation } from "@/hooks/assistant/useChangeMutation/useChangeMutation";
import { orpcClient } from "@/lib/orpc";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";

/** Puts an item back as it was before one change. */
export function useUndoChange(threadId: string, changeId: string, userId: string) {
  return useChangeMutation<void, AssistantUndo>({
    ...{ threadId, userId, id: changeId },
    send: () => orpcClient.assistant.undoChange({ id: threadId, changeId }),
    changesIn: ({ change }) => [change],
  });
}
