import { CommandPalette } from "@/components/command/command-palette";
import { ListDepartureProvider } from "@/components/navigation/list-departure/list-departure";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { act, render, renderHook, screen, userEvent } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NewExperimentForm } from "../new-experiment";

beforeEach(() => vi.mocked(useRouter().push).mockClear());
afterEach(() => sessionStorage.clear());

async function createWorkbookFromDirtyWizard() {
  const user = userEvent.setup();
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
  return user;
}

function mountWorkbookDialogOwner() {
  const open = vi.fn();
  renderHook(() => useCreateRequest("workbooks", open));
  return open;
}

describe("NewExperimentForm leave guard", () => {
  it("leaves for the workbook dialog once the user agrees", async () => {
    const user = await createWorkbookFromDirtyWizard();
    expect(useRouter().push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "experiments.unsavedLeave" }));

    expect(useRouter().push).toHaveBeenCalledExactlyOnceWith("/en-US/platform/workbooks");
    expect(mountWorkbookDialogOwner()).toHaveBeenCalledTimes(1);
  });

  it("stays without leaving a workbook request behind", async () => {
    const user = await createWorkbookFromDirtyWizard();

    await user.click(screen.getByRole("button", { name: "experiments.unsavedStay" }));

    expect(useRouter().push).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(mountWorkbookDialogOwner()).not.toHaveBeenCalled();
  });
});
