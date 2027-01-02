import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it } from "vitest";

import { AlertDialog, showAlert } from "./AlertDialog";

const tapBeside = () => fireEvent.press(screen.getByTestId("alert-backdrop"));

describe("AlertDialog", () => {
  it("closes on a tap beside the message", () => {
    render(<AlertDialog />);
    act(() => showAlert("Title", "Message"));

    tapBeside();

    expect(screen.queryByText("Message")).toBeNull();
  });

  it("keeps a message that is not dismissible open until a button is pressed", () => {
    render(<AlertDialog />);
    act(() => showAlert("Title", "Message", [{ text: "Dismiss" }], { dismissible: false }));

    tapBeside();
    expect(screen.getByText("Message")).toBeTruthy();

    fireEvent.press(screen.getByText("Dismiss"));
    expect(screen.queryByText("Message")).toBeNull();
  });
});
