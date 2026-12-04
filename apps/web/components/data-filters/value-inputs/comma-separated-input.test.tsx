import { fireEvent, render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { CommaSeparatedInput } from "./comma-separated-input";

describe("CommaSeparatedInput", () => {
  it("parses a pasted list and shows an external replacement", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <CommaSeparatedInput value={[]} onChange={onChange} numericType="DOUBLE" exclude={false} />,
    );
    const input = screen.getByRole("textbox");
    await user.click(input);
    await user.paste("1, 2");
    expect(onChange).toHaveBeenLastCalledWith([1, 2]);
    expect(input).toHaveValue("1, 2");

    rerender(
      <CommaSeparatedInput
        value={[4, 5]}
        onChange={onChange}
        numericType="DOUBLE"
        exclude={false}
      />,
    );
    expect(input).toHaveValue("4, 5");
  });

  it("renders an array value as a comma-separated string", () => {
    render(<CommaSeparatedInput value={["a", "b"]} onChange={vi.fn()} exclude={false} />);
    expect(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated")).toHaveValue(
      "a, b",
    );
  });

  it("splits user input and trims whitespace", () => {
    const onChange = vi.fn();
    render(<CommaSeparatedInput value={[]} onChange={onChange} exclude={false} />);
    fireEvent.change(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated"), {
      target: { value: "foo, bar ,baz" },
    });
    expect(onChange).toHaveBeenLastCalledWith(["foo", "bar", "baz"]);
  });

  it("converts strict decimal tokens and reports the ignored text", () => {
    const onChange = vi.fn();
    render(<CommaSeparatedInput value={[]} onChange={onChange} numericType="DOUBLE" exclude />);
    fireEvent.change(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated"), {
      target: { value: "1,2.5,-3e2,1d,Infinity,1e400" },
    });
    expect(onChange).toHaveBeenLastCalledWith([1, 2.5, -300]);
    expect(screen.getByRole("status")).toHaveTextContent("dataFilters.ignoredNonNumbers");
  });

  it("keeps numeric inclusion's Number conversion and string fallback without a warning", () => {
    const onChange = vi.fn();
    render(
      <CommaSeparatedInput value={[]} onChange={onChange} numericType="DOUBLE" exclude={false} />,
    );
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "0x10,1d,Infinity,1e400" },
    });
    expect(onChange).toHaveBeenLastCalledWith([16, "1d", "Infinity", "1e400"]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("drops empty entries", () => {
    const onChange = vi.fn();
    render(<CommaSeparatedInput value={[]} onChange={onChange} exclude={false} />);
    fireEvent.change(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated"), {
      target: { value: "a,,b," },
    });
    expect(onChange).toHaveBeenLastCalledWith(["a", "b"]);
  });
});
