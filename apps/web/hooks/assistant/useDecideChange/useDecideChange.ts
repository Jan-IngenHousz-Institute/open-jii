import { useChangeMutation } from "@/hooks/assistant/useChangeMutation/useChangeMutation";
import { orpcClient } from "@/lib/orpc";

import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";

/** The researcher's yes or no to a change that waits. A yes counts for what the card showed. */
export function useDecideChange(threadId: string, change: AssistantChange, userId: string) {
  const { id: changeId, inputDigest } = change;
  return useChangeMutation({
    ...{ threadId, userId, id: changeId },
    send: (isYes: boolean) =>
      isYes
        ? orpcClient.assistant.applyChange({ id: threadId, changeId, inputDigest })
        : orpcClient.assistant.rejectChange({ id: threadId, changeId }),
    changesIn: (decided) => [decided],
  });
}
