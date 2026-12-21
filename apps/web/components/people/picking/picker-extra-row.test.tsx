import { render, userEvent, within } from "@/test/test-utils";
import { Mail } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { PickerExtraRow } from "./picker-extra-row";

describe("<PickerExtraRow />", () => {
  it("shows its icon, title and second line, keeps the focus where it was, and can be turned off", async () => {
    const onClick = vi.fn();
    const { container, rerender } = render(
      <PickerExtraRow icon={Mail} title="new@uni.edu" detail="Invite" onClick={onClick} />,
    );
    const row = within(container).getByRole("button", { name: /new@uni\.edu/ });

    expect(row).toHaveTextContent("Invite");
    expect(row.querySelector("svg")).not.toBeNull();
    expect(row).toBeEnabled();
    await userEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(row).not.toHaveFocus();

    rerender(
      <PickerExtraRow icon={Mail} title="new@uni.edu" detail="Invite" onClick={onClick} disabled />,
    );
    expect(within(container).getByRole("button", { name: /new@uni\.edu/ })).toBeDisabled();
  });
});
