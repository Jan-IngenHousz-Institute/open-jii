import { render, screen, fireEvent } from "@testing-library/react-native";
import React from "react";
import { TouchableOpacity, useWindowDimensions, View } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { MultipleChoiceQuestion } from "./multiple-choice-question";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// FlashList virtualizes via native layout that doesn't exist under Node; render
// each item eagerly so the option buttons are present in the tree.
vi.mock("@shopify/flash-list", () => ({
  FlashList: ({ data, renderItem, keyExtractor }: any) =>
    React.createElement(
      View,
      null,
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

  it("fits the options to the window again after it is rotated or resized", () => {
    const optionWidths = () =>
      screen.UNSAFE_getAllByType(TouchableOpacity).map((option) => option.props.style.width);
    const node = makeNode(["Yes", "No"]);

    const { rerender } = render(
      <MultipleChoiceQuestion node={node} selectedValue="" onSelect={vi.fn()} />,
    );
    expect(optionWidths()).toEqual([355, 355]);

    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 1280,
      height: 800,
      scale: 2,
      fontScale: 1,
    });
    rerender(<MultipleChoiceQuestion node={node} selectedValue="" onSelect={vi.fn()} />);
    expect(optionWidths()).toEqual([620, 620]);
  });

  it("lets the answer pane size its own cells and keeps their height while filtering", () => {
    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 800,
      height: 360,
      scale: 2,
      fontScale: 1,
    });
    const node = makeNode(["A1", "A2", "B1", "B2", "C1", "C2"]);
    const renderOptions = (searchTerm: string) => (
      <MultipleChoiceQuestion
        node={node}
        selectedValue=""
        onSelect={vi.fn()}
        searchTerm={searchTerm}
      />
    );
    const { rerender } = render(renderOptions(""));
    const initial = screen.UNSAFE_getAllByType(TouchableOpacity)[0].props.style;
    expect(initial.width).toBeUndefined();

    rerender(renderOptions("B2"));
    expect(screen.getByText("B2")).toBeTruthy();
    expect(screen.UNSAFE_getByType(TouchableOpacity).props.style).toEqual(initial);
  });
  it("wraps filtered IDs all the way to their distinct suffixes in a narrow grid", () => {
    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 320,
      height: 640,
      scale: 2,
      fontScale: 1,
    });
    const ids = ["MEADOW2026ROW001", "MEADOW2026ROW002"];
    const onSelect = vi.fn();
    render(
      <MultipleChoiceQuestion
        node={makeNode([...ids, "C", "D", "E", "F"])}
        selectedValue=""
        searchTerm="MEADOW"
        onSelect={onSelect}
      />,
    );
    for (const id of ids) {
      const label = screen.getByText(id);
      expect(label.props.numberOfLines).toBeUndefined();
      fireEvent.press(label);
      expect(onSelect).toHaveBeenLastCalledWith(id);
    }
  });
});
