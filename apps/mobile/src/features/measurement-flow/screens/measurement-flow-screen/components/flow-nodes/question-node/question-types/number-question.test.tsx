import { fireEvent, render, screen } from "@testing-library/react-native";
import React, { useState } from "react";
import { Text, View } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { QuestionContent } from "~/shared/measurements/flow-node";

import { NumberQuestion } from "./number-question";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("lucide-react-native", () => ({
  X: () => React.createElement(View, { testID: "clear" }),
}));

const content: QuestionContent = {
  kind: "number",
  text: "Leaf width",
  placeholder: "Width",
  required: false,
};

const enter = (text: string) => {
  const onChange = vi.fn();
  render(<NumberQuestion content={content} value="" onChange={onChange} />);
  fireEvent.changeText(screen.getByPlaceholderText("Width"), text);
  return onChange;
};

const select = (start: number, end: number) =>
  fireEvent(screen.getByPlaceholderText("Width"), "selectionChange", {
    nativeEvent: { selection: { start, end } },
  });

/** Feeds the shown text back, one key at a time, as the phone does. `<` deletes the last character. */
const type = (keys: string) => {
  const input = screen.getByPlaceholderText("Width");
  return [...keys].map((key) => {
    const shown = String(input.props.value);
    const text = key === "<" ? shown.slice(0, -1) : shown + key;
    fireEvent.changeText(input, text);
    select(text.length, text.length);
    return String(input.props.value);
  });
};

function Question() {
  const [answer, setAnswer] = useState("");
  return (
    <>
      <NumberQuestion content={content} value={answer} onChange={setAnswer} />
      <Text onPress={() => setAnswer("7.125")}>scan</Text>
    </>
  );
}

describe("NumberQuestion", () => {
  it.each([
    ["1,5", "1.5"],
    ["-0,25", "-0.25"],
    ["1,", "1."],
    ["1.5", "1.5"],
    ["-2.75", "-2.75"],
    ["12", "12"],
    ["", ""],
  ])("saves %j as %j", (typed, saved) => {
    expect(enter(typed)).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("removes letters and units from a pasted value", () => {
    expect(enter("width 1,5 cm")).toHaveBeenCalledExactlyOnceWith("1.5");
  });

  it("reads several commas as thousands separators", () => {
    expect(enter("1,234,567")).toHaveBeenCalledExactlyOnceWith("1234567");
  });

  it("keeps the point as the decimal sign when the answer already has one", () => {
    expect(enter("1.5,")).toHaveBeenCalledExactlyOnceWith("1.5");
    expect(enter("1,234.5")).toHaveBeenCalledExactlyOnceWith("1234.5");
  });

  it("shows a typed comma as a point at once", () => {
    render(<Question />);
    expect(type("1,5")).toEqual(["1", "1.", "1.5"]);
  });

  it.each([
    ["1,234", "1.234"],
    ["1,234.5", "1234.5"],
    ["1,234,567", "1234567"],
    ["1,234,567,890", "1234567890"],
    ["-1,234,567.8", "-1234567.8"],
    ["1234,5", "1234.5"],
    ["1.234", "1.234"],
  ])("saves %j, typed key by key, as %j", (keys, saved) => {
    render(<Question />);
    expect(type(keys).at(-1)).toBe(saved);
  });

  it.each([
    ["1,,5", "1.5"],
    ["1,5,", "1.5"],
    ["0,125,", "0.125"],
    ["1.234,", "1.234"],
  ])("ignores the second sign in %j", (keys, saved) => {
    render(<Question />);
    expect(type(keys).at(-1)).toBe(saved);
  });

  it.each([
    ["a digit of a decimal", "1,2345<,567", "1234567"],
    ["a decimal comma", "1,5<<,25", "1.25"],
    ["a digit of a thousands group", "1,234,56<67,890", "1234567890"],
    ["a thousands group down to a short number", "1,234,<<,5", "12.5"],
  ])("goes on correctly after deleting %s", (_, keys, saved) => {
    render(<Question />);
    expect(type(keys).at(-1)).toBe(saved);
  });

  it.each([
    ["1,234", "1.234.5", "1234.5"],
    ["1,234,567", "1234567.8", "1234567.8"],
  ])("adds a decimal part pasted behind %j", (keys, text, saved) => {
    render(<Question />);
    type(keys);
    fireEvent.changeText(screen.getByPlaceholderText("Width"), text);
    expect(screen.getByPlaceholderText("Width").props.value).toBe(saved);
  });

  it.each([
    ["1,234.5", "1234.5"],
    ["1,234,567", "1234567"],
    ["1,234,567,890", "1234567890"],
    ["1,,5", "1.5"],
    ["1,2345<,567", "1234567"],
    ["1,234,56<67,890", "1234567890"],
    ["-0,25", "-0.25"],
  ])("keeps the value of %j when the next key arrives before a render", (keys, saved) => {
    let answer = "";
    const onChange = (next: string) => {
      answer = next;
    };
    const question = (value: string) => (
      <NumberQuestion content={content} value={value} onChange={onChange} />
    );
    const { rerender } = render(question(""));
    for (let delay = 0; delay < keys.length - 1; delay++) {
      rerender(question(""));
      let text = "";
      for (let i = 0; i < keys.length; i++) {
        text = keys[i] === "<" ? text.slice(0, -1) : text + keys[i];
        fireEvent.changeText(screen.getByPlaceholderText("Width"), text);
        if (i !== delay) {
          text = answer;
          rerender(question(text));
        }
      }
      expect(text).toBe(saved);
    }
  });

  it("reads a paste over the whole answer as a new number", () => {
    render(<Question />);
    const input = screen.getByPlaceholderText("Width");

    type("1,234,567");
    fireEvent.changeText(input, "1234567,8");
    expect(input.props.value).toBe("1234567.8");

    fireEvent.press(screen.getByTestId("clear"));
    type("1,234,567");
    fireEvent.changeText(input, "1234");
    expect(type(",5").at(-1)).toBe("1234.5");
  });

  it("reads a paste over the selected answer as a new number, also when it only adds a comma", () => {
    render(<Question />);
    type("1,234,567");
    select(0, 7);
    // Android puts the cursor behind the selection before it pastes.
    select(7, 7);
    fireEvent.changeText(screen.getByPlaceholderText("Width"), "1234567,");
    expect(type("8")).toEqual(["1234567.8"]);
  });

  it("forgets the comma when the answer is replaced or cleared", () => {
    render(<Question />);
    type("1,234");
    fireEvent.press(screen.getByText("scan"));
    expect(type(",")).toEqual(["7.125"]);

    fireEvent.press(screen.getByTestId("clear"));
    expect(type("1,5").at(-1)).toBe("1.5");
  });
});
