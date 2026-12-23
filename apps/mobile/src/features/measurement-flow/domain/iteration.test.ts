import { describe, expect, it } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import type { AnswersSnapshot } from "./iteration";
import { carryForwardAnswers, findNextMandatoryStep, firstManualQuestionNodeId } from "./iteration";

const makeQuestion = (id: string): FlowNode =>
  ({ id, type: "question", name: id, content: { kind: "text" } }) as FlowNode;

const makeInstruction = (id: string): FlowNode =>
  ({ id, type: "instruction", name: id, content: {} }) as FlowNode;

const answers = (overrides: Partial<AnswersSnapshot> = {}): AnswersSnapshot => ({
  answersHistory: [],
  autoincrementSettings: {},
  rememberAnswerSettings: {},
  ...overrides,
});

describe("findNextMandatoryStep", () => {
  const next = (
    fromIndex: number,
    flowNodes: FlowNode[],
    iterationCount: number,
    a: AnswersSnapshot = answers(),
  ) => findNextMandatoryStep({ fromIndex, flowNodes, iterationCount, answers: a });

  it("returns the next question index", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
    expect(next(0, nodes, 0)).toBe(1);
  });

  it("returns flowNodes.length when no mandatory step remains", () => {
    const nodes = [makeQuestion("q1")];
    expect(next(0, nodes, 0)).toBe(1);
  });

  it("skips instructions on iterations > 0", () => {
    const nodes = [makeQuestion("q1"), makeInstruction("i1"), makeQuestion("q2")];
    expect(next(0, nodes, 1)).toBe(2);
  });

  it("does not skip instructions on iteration 0", () => {
    const nodes = [makeQuestion("q1"), makeInstruction("i1"), makeQuestion("q2")];
    expect(next(0, nodes, 0)).toBe(1);
  });

  it("skips questions with auto-increment enabled", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
    expect(next(0, nodes, 0, answers({ autoincrementSettings: { q2: true } }))).toBe(2);
  });

  it("skips questions with remember-answer enabled", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
    expect(next(0, nodes, 0, answers({ rememberAnswerSettings: { q2: true } }))).toBe(2);
  });

  it("does not skip a required question with remember enabled when value is empty", () => {
    const nodes = [
      makeQuestion("q1"),
      { ...makeQuestion("q2"), content: { kind: "text", required: true } },
      makeQuestion("q3"),
    ];
    expect(next(0, nodes, 0, answers({ rememberAnswerSettings: { q2: true } }))).toBe(1);
  });

  it("skips a required question with remember enabled when it already has a value", () => {
    const nodes = [
      makeQuestion("q1"),
      { ...makeQuestion("q2"), content: { kind: "text", required: true } },
      makeQuestion("q3"),
    ];
    const a = answers({
      rememberAnswerSettings: { q2: true },
      answersHistory: [{ q2: "some value" }],
    });
    expect(next(0, nodes, 0, a)).toBe(2);
  });

  it("does not skip a required question with auto-increment enabled when value is empty", () => {
    const nodes = [
      makeQuestion("q1"),
      {
        ...makeQuestion("q2"),
        content: { kind: "multi_choice", required: true, options: ["a", "b"] },
      },
      makeQuestion("q3"),
    ];
    expect(next(0, nodes, 0, answers({ autoincrementSettings: { q2: true } }))).toBe(1);
  });
});

describe("Auto proceed", () => {
  const plot = {
    ...makeQuestion("plot"),
    content: { kind: "multi_choice", options: ["P1", " P2", "P3", "P4 "] },
  };
  const next = (previous: string, options = plot.content.options) => {
    const question = { ...plot, content: { ...plot.content, options } };
    const a = answers({
      answersHistory: [{ plot: previous }],
      autoincrementSettings: { plot: true },
    });
    const carried = carryForwardAnswers({ flowNodes: [question], iterationCount: 1, answers: a });
    const answersHistory = [...a.answersHistory, carried];
    return {
      answer: carried.plot,
      step: findNextMandatoryStep({
        fromIndex: -1,
        flowNodes: [question, makeQuestion("q2")],
        iterationCount: 1,
        answers: { ...a, answersHistory },
      }),
    };
  };

  it.each([
    ["P4 ", "P1"],
    ["P1", " P2"],
    [" P2", "P3"],
  ])("goes on from '%s', with or without a space in the option", (previous, answer) => {
    expect(next(previous)).toEqual({ answer, step: 1 });
  });

  it("takes the exact option when another one differs only by a space", () => {
    const options = ["P1 ", "P2", "P1", "P3"];
    expect(next("P1", options)).toEqual({ answer: "P3", step: 1 });
    expect(next("P1 ", options)).toEqual({ answer: "P2", step: 1 });
  });

  it("asks again when more than one option could be meant", () => {
    expect(next("P1", ["P1 ", "P2", " P1", "P3"])).toEqual({ answer: undefined, step: 0 });
  });

  it("asks an optional question again when the last answer is no longer an option", () => {
    expect(next("P9")).toEqual({ answer: undefined, step: 0 });
  });
});

describe("firstManualQuestionNodeId", () => {
  it("returns undefined when there are no nodes", () => {
    expect(firstManualQuestionNodeId([], answers())).toBeUndefined();
  });

  it("returns the id of the first manual question node", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2")];
    expect(firstManualQuestionNodeId(nodes, answers())).toBe("q1");
  });

  it("ignores instruction nodes", () => {
    const nodes = [makeInstruction("i1"), makeQuestion("q1"), makeQuestion("q2")];
    expect(firstManualQuestionNodeId(nodes, answers())).toBe("q1");
  });

  it("skips autoincrement question nodes", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
    expect(firstManualQuestionNodeId(nodes, answers({ autoincrementSettings: { q1: true } }))).toBe(
      "q2",
    );
  });

  it("skips remember-answer question nodes", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
    expect(
      firstManualQuestionNodeId(nodes, answers({ rememberAnswerSettings: { q1: true } })),
    ).toBe("q2");
  });

  it("returns undefined when all questions are autoincrement or remembered", () => {
    const nodes = [makeQuestion("q1"), makeQuestion("q2")];
    const a = answers({
      autoincrementSettings: { q1: true },
      rememberAnswerSettings: { q2: true },
    });
    expect(firstManualQuestionNodeId(nodes, a)).toBeUndefined();
  });
});
