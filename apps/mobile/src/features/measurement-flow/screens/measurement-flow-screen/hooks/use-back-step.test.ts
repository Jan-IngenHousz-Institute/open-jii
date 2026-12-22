import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { useBackStep } from "./use-back-step";

vi.mock("react-native", () => ({ Keyboard: { dismiss: vi.fn() } }));

const step = (id: string) =>
  ({ id, name: id, type: "instruction", content: { text: id } }) as FlowNode;

const goBack = () => renderHook(() => useBackStep()).result.current();
const isAsking = () => useExitFlowSheetStore.getState().isOpen;

beforeEach(() => {
  useExitFlowSheetStore.setState({ isOpen: false });
  useMeasurementFlowStore.setState({
    experimentId: "exp-1",
    flowNodes: [step("a"), step("b"), step("c")],
    currentFlowStep: 0,
    branchReturnStack: [],
    isFromOverview: false,
    isQuestionsSubmitPending: false,
  });
});

describe("useBackStep", () => {
  it("goes one step back", () => {
    useMeasurementFlowStore.setState({ currentFlowStep: 2 });
    goBack();
    expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(1);
    expect(isAsking()).toBe(false);
  });

  it("asks before leaving on the first step, and keeps the flow", () => {
    goBack();
    expect(isAsking()).toBe(true);
    expect(useMeasurementFlowStore.getState()).toMatchObject({
      experimentId: "exp-1",
      currentFlowStep: 0,
    });
  });

  it("asks where a branch landed without a step to return to", () => {
    useMeasurementFlowStore.setState({
      currentFlowStep: 2,
      branchReturnStack: [{ step: -1, landing: 2 }],
    });
    goBack();
    expect(isAsking()).toBe(true);
    expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(2);
  });

  it("returns to the step before a branch when there is one", () => {
    useMeasurementFlowStore.setState({
      currentFlowStep: 2,
      branchReturnStack: [{ step: 0, landing: 2 }],
    });
    goBack();
    expect(isAsking()).toBe(false);
    expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(0);
  });
});
