import { describe, expect, it } from "vitest";

import { withAssistantEvent } from "./assistant-answer.ts";
import { zAssistantSource, zAssistantTurnEvent } from "./assistant.schema.ts";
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

  it("puts a source before the text that marks it, and keeps that text in one piece", () => {
    const docs = {
      kind: "docs" as const,
      title: "Light response",
      heading: null,
      url: "https://docs.example.org/light",
      passage: "Adapt the leaf first.",
    };

    expect(
      draw([
        { type: "step", position: 1, step: 1, code: "docs", state: "started" },
        { type: "step", position: 2, step: 2, code: "search", state: "started" },
        { type: "step", position: 3, step: 1, code: "docs", state: "finished" },
        { type: "text", position: 4, text: "- Adapt it" },
        { type: "source", position: 5, number: 1, source: docs },
        { type: "text", position: 6, text: " 【1】.\n- Wait." },
      ]),
    ).toEqual([
      { type: "step", step: 1, code: "docs", state: "finished" },
      { type: "step", step: 2, code: "search", state: "started" },
      { type: "source", number: 1, source: docs },
      { type: "text", text: "- Adapt it 【1】.\n- Wait." },
    ]);
  });

  it("keeps a saved memory where it happened, between two pieces of text", () => {
    const saved = {
      ...{ type: "memory" as const, action: "added" as const, id: crypto.randomUUID() },
      ...{ kind: "preference" as const, text: "I use metric units", previousText: null },
    };

    expect(
      draw([
        { type: "text", position: 1, text: "Noted. " },
        { ...saved, position: 2 },
        { type: "text", position: 3, text: "Anything else?" },
      ]),
    ).toEqual([{ type: "text", text: "Noted. " }, saved, { type: "text", text: "Anything else?" }]);
  });

  it("puts a chart after the text before it, with its source first", () => {
    const source = { kind: "memory" as const, id: crypto.randomUUID(), text: "Any source" };
    const chart = {
      ...{ type: "chart" as const, experimentId: crypto.randomUUID(), source: 1 },
      chart: {
        ...{ name: "Phi2", chartFamily: "basic" as const, chartType: "line" as const },
        dataConfig: {
          tableName: "readings",
          dataSources: [{ tableName: "readings", role: "y" as const, columnName: "phi2" }],
        },
      },
    };

    expect(
      draw([
        { type: "text", position: 1, text: "Here it is." },
        { type: "source", position: 2, number: 1, source },
        zAssistantTurnEvent.parse({ ...chart, position: 3 }),
        { type: "text", position: 4, text: "It rises 【1】." },
      ]),
    ).toEqual([
      { type: "source", number: 1, source },
      { type: "text", text: "Here it is." },
      chart,
      { type: "text", text: "It rises 【1】." },
    ]);
  });

  it("keeps which guide a step read, and draws a step without one", () => {
    const events = [
      { type: "step", position: 1, step: 1, code: "guide", state: "started" },
      {
        ...{ type: "step", position: 2, step: 1, code: "guide", state: "finished" },
        guide: { name: "multispeq", version: "0a1b2c3d4e5f" },
      },
      { type: "step", position: 3, step: 2, code: "guide", state: "finished" },
    ].map((event) => zAssistantTurnEvent.parse(event));

    expect(draw(events)).toStrictEqual([
      {
        ...{ type: "step", step: 1, code: "guide", state: "finished" },
        guide: { name: "multispeq", version: "0a1b2c3d4e5f" },
      },
      { type: "step", step: 2, code: "guide", state: "finished" },
    ]);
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

describe("zAssistantSource", () => {
  it.each([
    ["https://docs.example.org/light#dark", true],
    ["http://localhost:3010/light", true],
    ["javascript:alert(1)", false],
    ["data:text/html,hello", false],
  ])("opens %s: %s", (url, isAllowed) => {
    const passage = { title: "Light", heading: null, url, passage: "Adapt the leaf first." };
    const paper = { ...passage, kind: "paper", authors: ["A. Nobody"], year: 2026, licence: "CC0" };
    for (const source of [{ ...passage, kind: "docs" }, paper]) {
      expect(zAssistantSource.safeParse(source).success).toBe(isAllowed);
    }
  });
});
