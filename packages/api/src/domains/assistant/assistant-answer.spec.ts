import { describe, expect, it } from "vitest";

import { withAssistantEvent } from "./assistant-answer.ts";
import type { AssistantAnswer, AssistantTurnEvent } from "./assistant.schema.ts";

const draw = (events: AssistantTurnEvent[], start: AssistantAnswer = []) =>
  events.reduce(withAssistantEvent, start);

describe("withAssistantEvent", () => {
  it("joins text in the order it arrives and leaves the earlier answer alone", () => {
    const start: AssistantAnswer = [{ type: "text", text: "Leaves " }];

    const answer = draw(
      [
        { type: "text", position: 2, text: "close " },
        { type: "heartbeat" },
        { type: "text", position: 3, text: "stomata." },
        { type: "end", position: 4, state: "succeeded", failureReason: null, canRetry: false },
      ],
      start,
    );

    expect(answer).toEqual([{ type: "text", text: "Leaves close stomata." }]);
    expect(start).toEqual([{ type: "text", text: "Leaves " }]);
  });

  it("leaves the answer alone for an event that a newer backend sends", () => {
    const newer = { type: "hologram", position: 2 } as unknown as AssistantTurnEvent;

    expect(
      draw([
        { type: "text", position: 1, text: "Leaves " },
        newer,
        { type: "text", position: 3, text: "breathe." },
      ]),
    ).toEqual([{ type: "text", text: "Leaves breathe." }]);
  });

  it("replaces a partly drawn answer with the saved one", () => {
    const saved: AssistantAnswer = [{ type: "text", text: "The whole answer" }];

    expect(draw([{ type: "answer", answer: saved }], [{ type: "text", text: "The wh" }])).toEqual(
      saved,
    );
  });
});
