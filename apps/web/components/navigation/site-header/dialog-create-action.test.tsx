import { render, screen, userEvent } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { afterEach, describe, it, expect, vi } from "vitest";

import { DialogCreateAction } from "./dialog-create-action";

describe("DialogCreateAction", () => {
  afterEach(() => {
    sessionStorage.clear();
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
