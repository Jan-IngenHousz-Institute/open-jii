import type { AssistantChangeState } from "@repo/api/domains/assistant/assistant.schema";

/** What a change did to the item: `made` also when nobody can say so for sure. */
export const CHANGE_OUTCOMES: Record<AssistantChangeState, "open" | "made" | "undone" | "nothing"> =
  {
    waiting: "open",
    running: "open",
    done: "made",
    partial: "made",
    unknown: "made",
    undone: "undone",
    rejected: "nothing",
    expired: "nothing",
    failed: "nothing",
  };

export function isWritten(state: AssistantChangeState): boolean {
  const outcome = CHANGE_OUTCOMES[state];
  return outcome === "made" || outcome === "undone";
}
