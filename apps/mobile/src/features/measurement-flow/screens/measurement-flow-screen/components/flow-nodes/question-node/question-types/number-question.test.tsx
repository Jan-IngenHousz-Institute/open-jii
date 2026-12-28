import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { View } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { QuestionContent } from "~/shared/measurements/flow-node";

import { NumberQuestion } from "./number-question";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("lucide-react-native", () => ({
  X: () => React.createElement(View),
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
});
