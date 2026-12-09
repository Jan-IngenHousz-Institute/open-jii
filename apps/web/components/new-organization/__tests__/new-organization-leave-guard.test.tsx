import { CommandPalette } from "@/components/command/command-palette";
import { ListDepartureProvider } from "@/components/navigation/list-departure/list-departure";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { act, render, renderHook, screen, userEvent } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NewOrganizationForm } from "../new-organization";

beforeEach(() => {
  vi.mocked(useRouter().push).mockClear();
});
afterEach(() => sessionStorage.clear());

async function createWorkbookFromDirtyWizard() {
  const user = userEvent.setup();
  render(
    <ListDepartureProvider>
      <NewOrganizationForm />
      <CommandPalette locale="en-US" />
    </ListDepartureProvider>,
  );
  await user.type(screen.getByRole("textbox", { name: "organizations.fields.name" }), "Dirty form");
  act(() => {
    window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
  });
  await user.click(await screen.findByText("commandPalette.entries.createWorkbook"));
  expect(await screen.findByText("organizations.create.unsavedChangesTitle")).toBeInTheDocument();
  return user;
}

function mountWorkbookDialogOwner() {
  const open = vi.fn();
  renderHook(() => useCreateRequest("workbooks", open));
  return open;
}

describe("NewOrganizationForm leave guard", () => {
  it("leaves for the workbook dialog once the user agrees", async () => {
    const user = await createWorkbookFromDirtyWizard();
    expect(useRouter().push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "organizations.create.unsavedLeave" }));

    expect(useRouter().push).toHaveBeenCalledExactlyOnceWith("/en-US/platform/workbooks");
    expect(mountWorkbookDialogOwner()).toHaveBeenCalledTimes(1);
  });

  it("stays without leaving a workbook request behind", async () => {
    const user = await createWorkbookFromDirtyWizard();

    await user.click(screen.getByRole("button", { name: "organizations.create.unsavedStay" }));

    expect(useRouter().push).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(mountWorkbookDialogOwner()).not.toHaveBeenCalled();
  });
});
