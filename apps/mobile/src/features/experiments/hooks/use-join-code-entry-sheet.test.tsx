import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { useJoinCodeEntrySheet } from "./use-join-code-entry-sheet";

vi.mock("~/features/experiments/components/join-code-entry-sheet", () => ({
  JoinCodeEntrySheet: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
    visible ? <button onClick={onClose}>close sheet</button> : null,
}));

function Host() {
  const { open, sheet } = useJoinCodeEntrySheet();
  return (
    <>
      <button onClick={open}>open sheet</button>
      {sheet}
    </>
  );
}

describe("useJoinCodeEntrySheet", () => {
  it("opens the sheet it hands back, closes it, and opens it again", () => {
    render(<Host />);
    expect(screen.queryByText("close sheet")).toBeNull();

    fireEvent.click(screen.getByText("open sheet"));
    fireEvent.click(screen.getByText("close sheet"));
    expect(screen.queryByText("close sheet")).toBeNull();

    fireEvent.click(screen.getByText("open sheet"));
    expect(screen.getByText("close sheet")).toBeTruthy();
  });
});
