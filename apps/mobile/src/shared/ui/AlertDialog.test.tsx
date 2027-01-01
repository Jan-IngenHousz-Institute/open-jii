import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it } from "vitest";

import { AlertDialog, showAlert } from "./AlertDialog";

const tapBeside = () => fireEvent.press(screen.getByTestId("alert-backdrop"));
const pressBack = () => fireEvent(screen.getByTestId("alert-backdrop"), "requestClose");

describe("AlertDialog", () => {
  it.each([
    ["a tap beside the message", tapBeside],
    ["Back", pressBack],
  ])("closes on %s", (_, close) => {
    render(<AlertDialog />);
    act(() => showAlert("Title", "Message"));

    close();

    expect(screen.queryByText("Message")).toBeNull();
  });

  it("keeps a message that is not dismissible open until a button is pressed", () => {
    render(<AlertDialog />);
    act(() => showAlert("Title", "Message", [{ text: "Dismiss" }], { dismissible: false }));

    tapBeside();
    pressBack();
    expect(screen.getByText("Message")).toBeTruthy();

    fireEvent.press(screen.getByText("Dismiss"));
    expect(screen.queryByText("Message")).toBeNull();
  });

  it("lets Back close the next message again", () => {
    render(<AlertDialog />);
    act(() => showAlert("First", "Message", [{ text: "Dismiss" }], { dismissible: false }));
    fireEvent.press(screen.getByText("Dismiss"));
    act(() => showAlert("Second", "Message"));

    pressBack();

    expect(screen.queryByText("Second")).toBeNull();
  });
});
