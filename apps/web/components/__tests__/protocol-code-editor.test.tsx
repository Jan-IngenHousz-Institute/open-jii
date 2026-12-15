import { fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, it, expect, vi } from "vitest";

import ProtocolCodeEditor from "../protocol-code-editor";

describe("ProtocolCodeEditor", () => {
  it("uses the current text for stats and copy, including invalid edits", async () => {
    const user = userEvent.setup();
    render(<ProtocolCodeEditor value={[{}]} label="Protocol Code" onChange={vi.fn()} />);
    expect(screen.getByText("Protocol Code")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("code-editor-textarea"), { target: { value: "[\n{" } });
    expect(screen.getByText("2 common.lines - 3 B")).toBeInTheDocument();
    expect(screen.getByTestId("json-format-toggle")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "common.copy" }));
    await expect(navigator.clipboard.readText()).resolves.toBe("[\n{");
  });

  it("reformats the recovered edit without reverting to the saved value", async () => {
    localStorage.clear();
    const raw = { current: '[{"averages":2}]' };
    const onChange = vi.fn();
    render(<ProtocolCodeEditor value={[{ averages: 1 }]} label="" raw={raw} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("json-format-toggle"));
    expect(raw.current).toBe(JSON.stringify([{ averages: 2 }], null, 2));
    expect(screen.getByTestId("code-editor-textarea")).toHaveValue(raw.current);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([{ averages: 2 }]));
  });
});
