import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { TextInput, TouchableOpacity } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { Button } from "~/shared/ui/Button";

import { CalibrationValuePrompt } from "./calibration-value-prompt";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

type ValueRequest = Extract<OperatorRequest, { kind: "readValue" }>;

function renderPrompt() {
  const request: ValueRequest = {
    kind: "readValue",
    prompt: "Type the reference reading",
    type: "number",
    resolve: vi.fn(),
    reject: vi.fn(),
  };
  render(<CalibrationValuePrompt request={request} />);
  return request;
}

// A press still fires on a disabled touchable under this harness, so read the prop it was handed.
function isRecordDisabled() {
  const record = screen
    .UNSAFE_getAllByType(Button)
    .find((node) => node.props.title === "prompt.record");
  return record?.findByType(TouchableOpacity).props.disabled;
}

describe("CalibrationValuePrompt", () => {
  it("refuses a comma, as the web bench does, rather than guess which separator it is", () => {
    renderPrompt();

    fireEvent.changeText(screen.UNSAFE_getByType(TextInput), "1,234");

    expect(screen.getByText("prompt.invalidNumber")).toBeTruthy();
    expect(isRecordDisabled()).toBe(true);
  });

  it("records a number written with a point", async () => {
    const request = renderPrompt();

    fireEvent.changeText(screen.UNSAFE_getByType(TextInput), "142.92");
    fireEvent.press(screen.getByText("prompt.record"));

    await waitFor(() => expect(request.resolve).toHaveBeenCalledWith(142.92));
  });
});
