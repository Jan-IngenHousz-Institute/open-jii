import { render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { UnitLookupFailed } from "./unit-lookup-failed";

describe("UnitLookupFailed", () => {
  it("says the platform could not be asked, and asks again", async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();

    render(<UnitLookupFailed onRetry={onRetry} />);
    await user.click(screen.getByRole("button", { name: "iot.devices.unitLookup.retry" }));

    expect(screen.getByText("iot.devices.unitLookup.failed")).toBeInTheDocument();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
