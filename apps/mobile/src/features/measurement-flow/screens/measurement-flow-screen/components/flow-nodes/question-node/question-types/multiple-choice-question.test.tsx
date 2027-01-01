import { render, screen, fireEvent } from "@testing-library/react-native";
import React, { useEffect } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import type { ViewStyle } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { MultipleChoiceQuestion } from "./multiple-choice-question";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// FlashList virtualizes via native layout that doesn't exist under Node; render
// each item eagerly so the option buttons are present in the tree.
vi.mock("@shopify/flash-list", () => ({
  FlashList: ({ data, renderItem, keyExtractor, ListHeaderComponent }: any) =>
    React.createElement(
      View,
      null,
      ListHeaderComponent,
      (data ?? []).map((item: any, index: number) =>
        React.createElement(
          React.Fragment,
          { key: keyExtractor ? keyExtractor(item, index) : index },
          renderItem({ item, index }),
        ),
      ),
    ),
}));

// lucide-react-native wraps react-native-svg (native); stub the selected-check.
vi.mock("lucide-react-native", () => ({
  Check: () => React.createElement(View),
}));

const makeNode = (options: string[], required = false): FlowNode =>
  ({
    id: "q1",
    name: "q1",
    type: "question",
    content: { kind: "multi_choice", text: "Pick one", options, required },
  }) as FlowNode;

describe("MultipleChoiceQuestion", () => {
  it("renders short options as selectable buttons", () => {
    const onSelect = vi.fn();
    render(
      <MultipleChoiceQuestion
        node={makeNode(["Yes", "No"])}
        selectedValue=""
        onSelect={onSelect}
      />,
    );

    fireEvent.press(screen.getByText("Yes"));
    expect(onSelect).toHaveBeenCalledWith("Yes");
  });

  it("renders the full text of long answers without truncation", () => {
    const longAnswer = "I strongly agree with this particular statement about the experiment";
    const onSelect = vi.fn();
    render(
      <MultipleChoiceQuestion
        node={makeNode([longAnswer, "No"])}
        selectedValue=""
        onSelect={onSelect}
      />,
    );

    // The whole answer is present (full-width list layout, no clipping).
    fireEvent.press(screen.getByText(longAnswer));
    expect(onSelect).toHaveBeenCalledWith(longAnswer);
  });

  it("toggles an optional selection off when the active option is pressed again", () => {
    const onSelect = vi.fn();
    render(
      <MultipleChoiceQuestion
        node={makeNode(["Yes", "No"], false)}
        selectedValue="Yes"
        onSelect={onSelect}
      />,
    );

    fireEvent.press(screen.getByText("Yes"));
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("offers up to twelve options at once", () => {
    const options = Array.from({ length: 12 }, (_, i) => `Option ${i + 1}`);
    render(<MultipleChoiceQuestion node={makeNode(options)} selectedValue="" onSelect={vi.fn()} />);
    for (const option of options) expect(screen.getByText(option)).toBeTruthy();
  });

  const setWindow = (width: number, height: number, fontScale = 1) =>
    vi.mocked(useWindowDimensions).mockReturnValue({ width, height, scale: 2, fontScale });

  it("keeps the header of a long list, and so the keyboard, while a search leaves few options", () => {
    setWindow(360, 800, 1.5);
    const mounted = vi.fn();
    const SearchField = () => {
      useEffect(() => mounted(), []);
      return null;
    };
    const question = (searchTerm: string) => (
      <MultipleChoiceQuestion
        node={makeNode([...Array.from({ length: 13 }, (_, i) => `P${i + 1}`), "Light green"])}
        selectedValue=""
        onSelect={vi.fn()}
        searchTerm={searchTerm}
        listHeader={<SearchField />}
      />
    );

    const { rerender } = render(question(""));
    rerender(question("P1"));

    expect(screen.queryByText("P2")).toBeNull();
    expect(screen.getByText("P13")).toBeTruthy();
    expect(mounted).toHaveBeenCalledOnce();
  });

  it("fits the options to the window again after it is rotated or resized", () => {
    setWindow(400, 800);
    const optionWidths = () =>
      screen
        .UNSAFE_getAllByType(Pressable)
        .map((option) => StyleSheet.flatten<ViewStyle>(option.props.style)?.width);
    const question = (
      <MultipleChoiceQuestion node={makeNode(["Yes", "No"])} selectedValue="" onSelect={vi.fn()} />
    );

    const { rerender } = render(question);
    expect(optionWidths()).toEqual([356, 356]);

    setWindow(1280, 800);
    rerender(React.cloneElement(question));
    expect(optionWidths()).toEqual([1236, 1236]);
  });
});
