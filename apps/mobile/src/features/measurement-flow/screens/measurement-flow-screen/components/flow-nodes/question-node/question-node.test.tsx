import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { NavigationButtons } from "../../navigation-buttons";
import { QuestionNode } from "./question-node";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/shared/ui/qr-scanner/qr-scanner-modal", () => ({ QRScannerModal: () => null }));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: { getState: () => ({ isExecuting: false }) },
}));

const numberQuestion = (id: string): FlowNode => ({
  id,
  name: id,
  type: "question",
  content: { kind: "number", text: id, placeholder: "Width", required: false },
  isStart: false,
});

function Flow() {
  const node = useMeasurementFlowStore((s) => s.flowNodes[s.currentFlowStep]);
  return (
    <>
      <QuestionNode node={node} />
      <NavigationButtons />
    </>
  );
}

const field = () => screen.getByPlaceholderText("Width");
const type = (keys: string) => {
  for (const key of keys) fireEvent.changeText(field(), String(field().props.value) + key);
};

beforeEach(() => {
  useFlowAnswersStore.getState().clearHistory();
  useMeasurementFlowStore.setState({
    experimentId: "exp-1",
    flowNodes: [numberQuestion("length"), numberQuestion("width")],
    currentFlowStep: 0,
    iterationCount: 0,
  });
});

describe("QuestionNode", () => {
  it("does not carry the comma of one number answer into another with the same value", () => {
    render(<Flow />);
    type("1.234");
    fireEvent.press(screen.getByText("measurementFlow:navigation.next"));
    type("1,234");
    fireEvent.press(screen.getByText("common:back"));

    expect(screen.getByText("length")).toBeTruthy();
    type(",");

    expect(field().props.value).toBe("1.234");
    expect(useFlowAnswersStore.getState().answersHistory).toEqual([
      { length: "1.234", width: "1.234" },
    ]);
  });
});
