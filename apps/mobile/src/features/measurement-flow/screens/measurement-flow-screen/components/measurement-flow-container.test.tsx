import { act, render, screen } from "@testing-library/react-native";
import React, { useEffect } from "react";
import { Text } from "react-native";
import { expect, it, vi } from "vitest";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useFlowSnapshotsStore } from "~/features/measurement-flow/stores/use-flow-snapshots-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { MeasurementFlowContainer } from "./measurement-flow-container";

const shown = vi.hoisted(() => vi.fn());
vi.mock("./flow-states/active-state", () => ({
  ActiveState: ({ currentNode }: { currentNode: FlowNode }) => {
    shown(currentNode.id);
    // A branch routes once, when it appears.
    useEffect(() => {
      if (currentNode.type === "branch") useMeasurementFlowStore.getState().setCurrentFlowStep(2);
    }, [currentNode.id, currentNode.type]);
    return <Text>{currentNode.id}</Text>;
  },
}));
vi.mock("./flow-nodes/questions-only-submit-node", () => ({ QuestionsOnlySubmitNode: () => null }));
vi.mock("./flow-states/resume-unavailable-state", () => ({ ResumeUnavailableState: () => null }));

// An empty question opens the keyboard, also when it is there for one frame only.
it("goes to the next reading without showing the question that is already answered", () => {
  useMeasurementFlowStore.setState({
    experimentId: "exp-1",
    flowNodes: [
      {
        id: "height",
        name: "height",
        type: "question",
        isStart: true,
        content: { kind: "number" },
      },
      { id: "command", name: "command", type: "measurement", isStart: false, content: {} },
    ] as FlowNode[],
    currentFlowStep: 1,
    iterationCount: 0,
    isQuestionsSubmitPending: false,
  });
  useFlowAnswersStore.setState({
    answersHistory: [{ height: "42" }],
    rememberAnswerSettings: { height: true },
  });
  render(<MeasurementFlowContainer />);

  act(() => {
    useMeasurementFlowStore.getState().nextStep();
  });

  expect(useMeasurementFlowStore.getState().iterationCount).toBe(1);
  expect(screen.getByText("command")).toBeTruthy();
  expect(shown).not.toHaveBeenCalledWith("height");
});

it("does not go back to a branch that has routed when a flow resumes after a restart", () => {
  useFlowSnapshotsStore.getState().setSnapshots("v1", {
    protocols: { p1: { code: [{ pulses: [1] }], family: "multispeq" } },
    macros: {},
  });
  useMeasurementFlowStore.setState({
    experimentId: "exp-1",
    workbookVersionId: "v1",
    flowNodes: [
      {
        id: "height",
        name: "height",
        type: "question",
        isStart: true,
        content: { kind: "number" },
      },
      { id: "branch", name: "branch", type: "branch", isStart: false, content: {} },
      {
        id: "scan",
        name: "scan",
        type: "measurement",
        isStart: false,
        // As stored on the phone: without the code.
        content: { protocolId: "p1", protocol: { family: "multispeq" } },
      },
    ] as FlowNode[],
    cells: [],
    currentFlowStep: 2,
    iterationCount: 1,
    iterationAnchor: undefined,
    isQuestionsSubmitPending: false,
  });
  useFlowAnswersStore.setState({
    answersHistory: [{ height: "42" }, { height: "42" }],
    rememberAnswerSettings: { height: true },
  });

  render(<MeasurementFlowContainer />);

  expect(screen.getByText("scan")).toBeTruthy();
});
