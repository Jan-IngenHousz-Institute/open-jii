import { ASSISTANT_MARKS, withAssistantEvent } from "@repo/api/domains/assistant/assistant-answer";
import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";

import { success } from "../../common/utils/fp-utils";
import { ANSWER_MAX_LENGTH, AnswerDraft } from "./answer-draft";
import type { PositionedEvent } from "./answer-draft";
import { AnswerSources } from "./answer-sources";

const source = (title: string): AssistantSource => ({
  kind: "item",
  itemType: "protocol",
  title,
  path: `/platform/protocols/${title}`,
});

describe("AnswerDraft", () => {
  /** What a reader has after every piece, and at the end. */
  function read(pieces: string[]) {
    const sources = new AnswerSources();
    for (const title of ["A", "B", "C"]) sources.add(source(title));
    const draft = new AnswerDraft("gpt-6-1-terra", sources);
    const seen: string[] = [];
    const answer = () =>
      draft
        .events()
        .map(({ event }) => event)
        .reduce(withAssistantEvent, []);
    const text = () => answer().flatMap((part) => (part.type === "text" ? [part.text] : []));
    for (const piece of pieces) {
      draft.add(piece);
      seen.push(text().join(""));
    }
    draft.endText();
    return { seen, text: text().join(""), answer: answer() };
  }

  it("numbers sources by their first mark and sends each once, before that mark", () => {
    expect(read(["Dark 【3】, light 【1】 and dark 【3】."]).answer).toEqual([
      { type: "source", number: 1, source: source("C") },
      { type: "source", number: 2, source: source("A") },
      { type: "text", text: "Dark 【1】, light 【2】 and dark 【1】." },
    ]);
  });

  it.each([
    ["One 【2】 two 【9】.", "One 【1】 two."],
    ["A claim 【4】.", "A claim."],
    ["A claim 【0】.", "A claim."],
    ["A claim 【1, 9, 2】.", "A claim 【1】【2】."],
    ["A claim 【 1 ;2 】.", "A claim 【1】【2】."],
    ["A claim 【2†lines 3-4】.", "A claim 【1】."],
    ["A claim 【1】【1】.", "A claim 【1】【1】."],
    ["Many digits 【12345】.", "Many digits."],
    ["Zeros 【00001】 and 【00004】.", "Zeros 【1】 and."],
    ["Over two lines 【2\n】.", "Over two lines 【1】."],
    ["Two  spaces  【9】  stay", "Two  spaces   stay"],
    ["Halves 【【9】7】.", "Halves7】."],
    ["Halves 【1【9】】.", "Halves】."],
    ["Halves 【1 【2】.", "Halves 【1】."],
    ["Halves 【1†see 【2】.", "Halves 【1】."],
    ["Cut short 【1", "Cut short"],
    ["Cut short 【1, 2†lin", "Cut short"],
    ["Cut short 【", "Cut short"],
    ["Ends in a space ", "Ends in a space "],
    ["A title 【光合作用】 stays.", "A title 【光合作用】 stays."],
    ["A list 【1, two】 stays.", "A list 【1, two】 stays."],
    ["Never closed 【see the next lines", "Never closed 【see the next lines"],
    [`Long 【${"a".repeat(90)}】 stays.`, `Long 【${"a".repeat(90)}】 stays.`],
    [`Long 【1†${"a".repeat(90)}】.`, `Long 【1†${"a".repeat(90)}】.`],
    ["Lines 【one\ntwo】 and 【1†one\ntwo】.", "Lines 【one\ntwo】 and 【1†one\ntwo】."],
  ])("makes %j into %j, wherever it is cut", (said, shown) => {
    const isKnown = (text: string) =>
      [...text.matchAll(ASSISTANT_MARKS)].every(([, number]) => ["1", "2"].includes(number));
    const cuts = Array.from({ length: said.length + 1 }, (_, cut) => [
      said.slice(0, cut),
      said.slice(cut),
    ]);
    for (const pieces of [...cuts, [...said]]) {
      const { seen, text } = read(pieces);
      expect(text).toBe(shown);
      // What a reader has is never taken back.
      for (const early of seen) expect(shown.startsWith(early)).toBe(true);
      expect(isKnown(text)).toBe(true);
    }
  });

  it("leaves a mark out when only a part of it would fit", () => {
    const sources = new AnswerSources();
    sources.add(source("A"));
    const draft = new AnswerDraft("gpt-6-1-terra", sources);
    const words = "a".repeat(ANSWER_MAX_LENGTH - 2);
    expect(draft.add(`${words}【1】a`)).toBe(false);
    expect(draft.events({ isLast: true }).map(({ event }) => event)).toEqual([
      { type: "text", text: words },
    ]);
  });

  it("puts a change where it was made, and keeps text that came while it was stored", async () => {
    const draft = new AnswerDraft("gpt-6-1-terra", new AnswerSources());
    draft.add("Before.");
    const answer: PositionedEvent[] = [];
    const write = (events: PositionedEvent[]) => {
      answer.push(...events);
      return Promise.resolve(success(true));
    };
    await draft.store(
      (events) => {
        draft.add(" After.");
        // The regular write waits until the change is stored.
        void draft.store(write);
        return write(events);
      },
      { type: "change", changeId: "id" },
    );
    await draft.store(write);
    expect(answer.map(({ event }) => event).reduce(withAssistantEvent, [])).toEqual([
      { type: "text", text: "Before." },
      { type: "change", changeId: "id" },
      { type: "text", text: " After." },
    ]);
    const positions = answer.map(({ position }) => position);
    expect(positions).toEqual([...new Set(positions)].toSorted((a, b) => a - b));
  });

  it("counts a call that was not sent only until the end", () => {
    const draft = new AnswerDraft("gpt-6-1-terra", new AnswerSources());
    const settle = draft.startCall(4_000);
    expect(draft.usage()).toMatchObject({ inputTokens: 1_000, isUsageEstimated: true });
    expect(draft.usage({ isLast: true })).toMatchObject({
      ...{ inputTokens: 0, costMicroUsd: 0, isUsageEstimated: false },
    });
    settle(true);
    expect(draft.usage({ isLast: true })).toMatchObject({ inputTokens: 1_000 });
  });

  it("forgets a call that is refused after the next one started", () => {
    const draft = new AnswerDraft("gpt-6-1-terra", new AnswerSources());
    const refuse = draft.startCall(4_000);
    draft.startCall(8_000)(true);
    refuse(false);
    expect(draft.usage({ isLast: true })).toMatchObject({ inputTokens: 2_000 });
    draft.addUsage({ inputTokens: 1_900, cachedInputTokens: 0, outputTokens: 10 });
    expect(draft.usage()).toMatchObject({ inputTokens: 1_900, isUsageEstimated: false });
  });

  it("counts each call at the price of its own model", () => {
    const draft = new AnswerDraft("gpt-6-3-astra", new AnswerSources());
    const usage = { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 0 };
    draft.addUsage(usage);
    draft.startCall(8_000, "gpt-6-1-terra")(true);
    expect(draft.usage()).toMatchObject({ inputTokens: 3_000, costMicroUsd: 8_800 + 2_200 });
    draft.addUsage(usage);
    expect(draft.usage()).toMatchObject({
      ...{ inputTokens: 2_000, costMicroUsd: 8_800 + 1_100, isUsageEstimated: false },
    });
  });
});
