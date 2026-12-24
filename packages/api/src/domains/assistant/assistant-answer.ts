import type { AssistantAnswer, AssistantLogEvent, AssistantTurnEvent } from "./assistant.schema.ts";

/**
 * The answer once `event` has arrived. Folding a turn's events in order, from an empty answer,
 * gives what the backend saves and what a reader draws.
 */
export function withAssistantEvent(
  answer: AssistantAnswer,
  event: AssistantLogEvent | AssistantTurnEvent,
): AssistantAnswer {
  switch (event.type) {
    case "text": {
      const last = answer.length > 0 ? answer[answer.length - 1] : undefined;
      return last?.type === "text"
        ? [...answer.slice(0, -1), { type: "text", text: last.text + event.text }]
        : [...answer, { type: "text", text: event.text }];
    }
    case "answer":
      return event.answer;
    // A tab opened before a deploy can also receive a type it does not know.
    default:
      return answer;
  }
}
