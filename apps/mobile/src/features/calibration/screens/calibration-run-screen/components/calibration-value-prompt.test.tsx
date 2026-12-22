import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { TextInput, TouchableOpacity } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { Button } from "~/shared/ui/Button";

import { CalibrationValuePrompt } from "./calibration-value-prompt";

const locale = vi.hoisted(() => ({ decimalSeparator: "." }));

vi.mock("expo-localization", () => ({
  useLocales: () => [locale],
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { separator?: string }) =>
      values?.separator === undefined ? key : `${key} ${values.separator}`,
  }),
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

function type(text: string) {
  fireEvent.changeText(screen.UNSAFE_getByType(TextInput), text);
}

// A press still fires on a disabled touchable under this harness, so read the prop it was handed.
function isRecordDisabled() {
  const record = screen
    .UNSAFE_getAllByType(Button)
    .find((node) => node.props.title === "prompt.record");
  return record?.findByType(TouchableOpacity).props.disabled;
}

beforeEach(() => {
  locale.decimalSeparator = ".";
});

describe("CalibrationValuePrompt on a phone whose decimal separator is a full stop", () => {
  it("records a number written with a full stop", async () => {
    const request = renderPrompt();

    type("142.92");
    fireEvent.press(screen.getByText("prompt.record"));

    await waitFor(() => expect(request.resolve).toHaveBeenCalledWith(142.92));
  });

  it("refuses a comma and names the full stop", () => {
    renderPrompt();

    type("142,92");

    expect(screen.getByText("prompt.invalidNumber .")).toBeTruthy();
    expect(isRecordDisabled()).toBe(true);
  });
});

describe("CalibrationValuePrompt on a phone whose decimal separator is a comma", () => {
  beforeEach(() => {
    locale.decimalSeparator = ",";
  });

  it("records a number written with a comma as the same number", async () => {
    const request = renderPrompt();

    type("142,92");
    fireEvent.press(screen.getByText("prompt.record"));

    await waitFor(() => expect(request.resolve).toHaveBeenCalledWith(142.92));
  });

  it("refuses a full stop rather than read it as a decimal or a thousands mark, and names the comma", () => {
    renderPrompt();

    type("1.234");

    expect(screen.getByText("prompt.invalidNumber ,")).toBeTruthy();
    expect(isRecordDisabled()).toBe(true);
  });
});
