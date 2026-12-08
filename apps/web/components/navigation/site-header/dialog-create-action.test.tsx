import { render, screen, userEvent } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { afterEach, describe, it, expect, vi } from "vitest";

import { DialogCreateAction } from "./dialog-create-action";

describe("DialogCreateAction", () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it("returns to the calibration list when started from a calibration's detail page", async () => {
    vi.mocked(usePathname).mockReturnValue("/en/platform/calibrations/cal-1");
    const user = userEvent.setup();
    const { router } = render(
      <DialogCreateAction section="calibrations" locale="en" label="New" />,
    );

    await user.click(screen.getByRole("button", { name: "New" }));

    expect(router.push).toHaveBeenCalledWith("/en/platform/calibrations");
  });

  it("goes to the section list when started from another section", async () => {
    vi.mocked(usePathname).mockReturnValue("/en/platform/experiments");
    const user = userEvent.setup();
    const { router } = render(
      <DialogCreateAction section="devices" locale="en" label="Register" />,
    );

    await user.click(screen.getByRole("button", { name: "Register" }));

    expect(router.push).toHaveBeenCalledWith("/en/platform/devices");
  });
});
