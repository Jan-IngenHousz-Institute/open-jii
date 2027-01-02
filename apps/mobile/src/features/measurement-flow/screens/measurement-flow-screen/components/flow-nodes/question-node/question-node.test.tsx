import { fireEvent, render, screen, within } from "@testing-library/react-native";
import React from "react";
import { Keyboard, ScrollView, useWindowDimensions, View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FlowHero } from "~/features/measurement-flow/components/flow-hero";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { NavigationButtons } from "../../navigation-buttons";
import { QuestionNode } from "./question-node";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/shared/ui/qr-scanner/qr-scanner-modal", () => ({ QRScannerModal: () => null }));

// Only the native list needs a stand-in. Keep real option buttons and stores.
vi.mock("@shopify/flash-list", () => ({
  FlashList: ({
    data,
    renderItem,
  }: {
    data: string[];
    renderItem: (row: { item: string }) => React.ReactNode;
  }) => (
    <View>
      {data.map((item) => (
        <View key={item}>{renderItem({ item })}</View>
      ))}
    </View>
  ),
}));

const listQuestion = (id: string, options: string[]): FlowNode => ({
  id,
  name: id,
  type: "question",
  content: { kind: "multi_choice", text: id, options, required: true },
  isStart: false,
});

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
  vi.mocked(useWindowDimensions).mockReset();
  vi.mocked(Keyboard.metrics).mockReset();
  useFlowAnswersStore.getState().clearHistory();
  useMeasurementFlowStore.setState({
    experimentId: "exp-1",
    flowNodes: [numberQuestion("length"), numberQuestion("width")],
    currentFlowStep: 0,
    iterationCount: 0,
  });
});

describe("QuestionNode", () => {
  it("keeps the controls beside the answers in a short wide window and preserves them on rotation", () => {
    const node = listQuestion("Which plot?", ["A1", "A2", "B1", "B2"]);
    const controls = () => within(screen.UNSAFE_getByType(ScrollView));
    const search = "measurementFlow:questionNode.searchPlaceholder";
    const dimensions = vi.mocked(useWindowDimensions);
    dimensions.mockReturnValue({ width: 800, height: 360, scale: 2, fontScale: 1 });
    const { rerender } = render(<QuestionNode node={node} />);

    expect(controls().getByText("Which plot?")).toBeTruthy();
    expect(controls().queryByText("B2")).toBeNull();
    expect(screen.getByText("B2")).toBeTruthy();
    const [remember] = controls().getAllByRole("checkbox");
    fireEvent.press(remember);
    expect(useFlowAnswersStore.getState().isRememberAnswerEnabled(node.id)).toBe(true);
    fireEvent.press(controls().getAllByRole("checkbox")[1]);
    expect(useFlowAnswersStore.getState().isRememberAnswerEnabled(node.id)).toBe(false);
    fireEvent.changeText(controls().getByPlaceholderText(search), "B");
    expect(screen.queryByText("A1")).toBeNull();

    dimensions.mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 1 });
    rerender(<QuestionNode node={node} />);
    expect(controls().getByText("B2")).toBeTruthy();
    expect(controls().getByPlaceholderText(search).props.value).toBe("B");
    expect(controls().getAllByRole("checkbox")[1].props.accessibilityState.checked).toBe(true);
  });

  it("makes room for search results above a docked landscape keyboard without losing the filter", () => {
    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 640,
      height: 320,
      scale: 2,
      fontScale: 1,
    });
    useMeasurementFlowStore.setState({
      flowNodes: [listQuestion("plot", ["A1", "B2"]), listQuestion("crop", ["Corn", "Rice"])],
    });
    const form = () => (
      <>
        <FlowHero title="Trial" onExitPress={vi.fn()} />
        <Flow />
      </>
    );
    const { rerender } = render(form());
    const search = "measurementFlow:questionNode.searchPlaceholder";
    const field = screen.getByPlaceholderText(search);
    expect(field.props.disableFullscreenUI).toBe(true);
    fireEvent.press(screen.getAllByRole("checkbox")[0]);
    vi.mocked(Keyboard.metrics).mockReturnValue({
      height: 205,
      width: 640,
      screenX: 0,
      screenY: 115,
    });
    rerender(form());
    expect(screen.queryByText("Trial")).toBeNull();
    expect(screen.queryByText("common:back")).toBeNull();
    expect(screen.queryByText("plot")).toBeNull();
    expect(screen.getByPlaceholderText(search)).toBe(field);
    fireEvent.changeText(field, "B");
    expect(screen.getByText("B2")).toBeTruthy();
    expect(screen.queryByText("A1")).toBeNull();

    vi.mocked(Keyboard.metrics).mockReturnValue(undefined);
    rerender(form());
    expect(screen.getByText("Trial")).toBeTruthy();
    expect(screen.getByText("common:back")).toBeTruthy();
    expect(screen.getByText("plot")).toBeTruthy();
    expect(screen.getAllByRole("checkbox")[0].props.accessibilityState.checked).toBe(true);
    expect(screen.getByPlaceholderText(search).props.value).toBe("B");
  });

  it("does not filter the next question by the previous answer search", () => {
    useMeasurementFlowStore.setState({
      flowNodes: [listQuestion("plot", ["A1", "B2"]), listQuestion("crop", ["Corn", "Rice"])],
    });
    render(<Flow />);
    fireEvent.changeText(
      screen.getByPlaceholderText("measurementFlow:questionNode.searchPlaceholder"),
      "B2",
    );
    fireEvent.press(screen.getByText("B2"));
    expect(screen.getByText("Corn")).toBeTruthy();
    expect(screen.getByText("Rice")).toBeTruthy();
    expect(useFlowAnswersStore.getState().getAnswer(0, "plot")).toBe("B2");
  });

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
