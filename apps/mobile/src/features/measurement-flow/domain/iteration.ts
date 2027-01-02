import type { FlowNode, QuestionContent } from "~/shared/measurements/flow-node";

// Pure iteration rules: which answers carry into a new iteration and which
// step needs manual input next. Callers (flow-actions, use-iteration-state-
// sync) read the stores once, pass snapshots in, and apply the returned
// answers via the answers store.

export interface AnswersSnapshot {
  answersHistory: Record<string, string>[];
  autoincrementSettings: Record<string, boolean>;
  rememberAnswerSettings: Record<string, boolean>;
}

function answerOf(answers: AnswersSnapshot, cycle: number, name: string): string | undefined {
  return answers.answersHistory[cycle]?.[name];
}

function isAutoincrementEnabled(answers: AnswersSnapshot, name: string): boolean {
  return answers.autoincrementSettings[name] ?? false;
}

function isRememberEnabled(answers: AnswersSnapshot, name: string): boolean {
  return answers.rememberAnswerSettings[name] ?? false;
}

/**
 * Returns the index of the next step after `fromIndex` that needs manual input.
 * Skips:
 * - instruction steps on iterations > 0
 * - question steps with auto-increment or remember enabled,
 *   unless the question is required and has no value yet, or auto-increment
 *   found no next value for the last answer
 * Returns `flowNodes.length` if no mandatory step remains.
 */
export function findNextMandatoryStep(args: {
  fromIndex: number;
  flowNodes: FlowNode[];
  iterationCount: number;
  answers: AnswersSnapshot;
}): number {
  const { fromIndex, flowNodes, iterationCount, answers } = args;
  for (let i = fromIndex + 1; i < flowNodes.length; i++) {
    const node = flowNodes[i];
    if (node.type === "instruction" && iterationCount > 0) continue;
    if (node.type === "question") {
      const isAutoOrRemember =
        isAutoincrementEnabled(answers, node.id) || isRememberEnabled(answers, node.id);
      const hasValue = !!answerOf(answers, iterationCount, node.id)?.trim();
      const isLost =
        !hasValue &&
        isAutoincrementEnabled(answers, node.id) &&
        !!answerOf(answers, iterationCount - 1, node.id)?.trim();
      if (isAutoOrRemember && !isLost && (!node.content.required || hasValue)) continue;
    }
    return i;
  }
  return flowNodes.length;
}

// On entering iteration `iterationCount`, carry forward remembered /
// auto-incremented answers from the previous iteration, as they are now and
// under the settings that are on now. A remembered value is stored trimmed.
export function carryForwardAnswers(args: {
  flowNodes: FlowNode[];
  iterationCount: number;
  answers: AnswersSnapshot;
}): Record<string, string> {
  const { flowNodes, iterationCount, answers } = args;
  const carried: Record<string, string> = {};

  for (const node of flowNodes) {
    if (node.type !== "question") continue;
    const content = node.content as QuestionContent | undefined;
    if (!content) continue;

    const stored = answerOf(answers, iterationCount - 1, node.id) ?? "";
    const previous = stored.trim();
    if (!previous) continue;

    if (content.kind === "multi_choice" && isAutoincrementEnabled(answers, node.id)) {
      const options = content.options ?? [];
      if (!options.length) continue;
      const matches = options.includes(stored)
        ? [stored]
        : options.filter((option) => option.trim() === previous);
      // Unknown, old or unclear value: ask again rather than guess an option.
      if (matches.length !== 1) continue;
      const idx = options.indexOf(matches[0]);
      carried[node.id] = options[(idx + 1) % options.length];
      continue;
    }

    if (isRememberEnabled(answers, node.id)) {
      carried[node.id] = previous;
    }
  }

  return carried;
}

// The AutoProceededSummary banner anchors to the first question that is
// neither auto-incremented nor remembered at the start of an iteration.
export function firstManualQuestionNodeId(
  flowNodes: FlowNode[],
  answers: AnswersSnapshot,
): string | undefined {
  return flowNodes.find(
    (n) =>
      n.type === "question" &&
      !isAutoincrementEnabled(answers, n.id) &&
      !isRememberEnabled(answers, n.id),
  )?.id;
}
