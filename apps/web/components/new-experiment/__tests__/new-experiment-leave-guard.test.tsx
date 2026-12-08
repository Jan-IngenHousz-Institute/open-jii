import { CommandPalette } from "@/components/command/command-palette";
import { ListDepartureProvider } from "@/components/navigation/list-departure/list-departure";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { act, render, screen, userEvent } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NewExperimentForm } from "../new-experiment";

afterEach(() => sessionStorage.clear());

describe("NewExperimentForm leave guard", () => {
  it("asks before a palette command leaves a dirty wizard", async () => {
    const user = userEvent.setup();
    const push = vi.mocked(useRouter().push);
    push.mockClear();

    render(
      <ListDepartureProvider>
        <NewExperimentForm />
        <CommandPalette locale="en-US" />
      </ListDepartureProvider>,
    );

    await user.type(screen.getByRole("textbox", { name: "newExperiment.name" }), "Dirty form");
    act(() => {
      window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
    });
    await user.click(await screen.findByText("commandPalette.entries.createWorkbook"));

    expect(await screen.findByText("experiments.unsavedChangesTitle")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "experiments.unsavedLeave" }));

    expect(push).toHaveBeenCalledExactlyOnceWith("/en-US/platform/workbooks");
  });
});
