import { render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it } from "vitest";

import { MAX_PIECES, StepBar } from "./step-bar";

const pieces = () => screen.getByTestId("step-bar", { includeHiddenElements: true }).children;

describe("StepBar", () => {
  it("draws one piece per step", () => {
    render(<StepBar step={3} total={6} />);
    expect(pieces()).toHaveLength(6);
  });

  it("becomes one line when the pieces would be too short to count", () => {
    render(<StepBar step={3} total={MAX_PIECES + 1} />);
    expect(pieces()).toHaveLength(1);
  });
});
