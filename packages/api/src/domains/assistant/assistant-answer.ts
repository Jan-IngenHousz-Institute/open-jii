import type { AssistantAnswer, AssistantLogEvent, AssistantTurnEvent } from "./assistant.schema.ts";

/** Finds the marks in an answer's text. The group is the number of the source. */
export const ASSISTANT_MARKS = /【(\d+)】/g;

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
      const last = lastText(answer);
      return last
        ? [...answer.slice(0, -1), { type: "text", text: last.text + event.text }]
        : [...answer, { type: "text", text: event.text }];
    }
    case "step": {
      const { type, step, code, state, guide } = event;
      const part = { type, step, code, state, ...(guide && { guide }) };
      const isKnown = answer.some((known) => known.type === "step" && known.step === step);
      return isKnown
        ? answer.map((known) => (known.type === "step" && known.step === step ? part : known))
        : [...answer, part];
    }
    case "source": {
      const { type, number, source } = event;
      // Before the text it interrupts, so that text stays in one piece.
      const last = lastText(answer);
      const part = { type, number, source };
      return last ? [...answer.slice(0, -1), part, last] : [...answer, part];
    }
    case "change":
      return [...answer, { type: event.type, changeId: event.changeId }];
    case "memory": {
      const { type, action, id, kind, text, previousText } = event;
      return [...answer, { type, action, id, kind, text, previousText }];
    }
    case "chart": {
      const { type, experimentId, chart, source } = event;
      return [...answer, { type, experimentId, chart, source }];
    }
    case "answer":
      return event.answer;
    // A tab opened before a deploy can also receive a type it does not know.
    default:
      return answer;
  }
}

function lastText(answer: AssistantAnswer) {
  const last = answer.length > 0 ? answer[answer.length - 1] : undefined;
  return last?.type === "text" ? last : undefined;
}
