import { CommandPalette } from "@/components/command/command-palette";
import { ListDepartureProvider } from "@/components/navigation/list-departure/list-departure";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { server } from "@/test/msw/server";
import { act, render, renderHook, screen, userEvent } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { NewProtocolForm } from "../new-protocol";

beforeEach(() => {
  vi.mocked(useRouter().push).mockClear();
  server.mount(contract.macros.listMacros, { body: [] });
});
afterEach(() => sessionStorage.clear());

async function createWorkbookFromDirtyWizard() {
  const user = userEvent.setup();
  render(
    <ListDepartureProvider>
      <NewProtocolForm />
      <CommandPalette locale="en-US" />
    </ListDepartureProvider>,
  );
  await user.type(screen.getByRole("textbox", { name: "newProtocol.name" }), "Dirty form");
  act(() => {
    window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
  });
  await user.click(await screen.findByText("commandPalette.entries.createWorkbook"));
  expect(await screen.findByText("newProtocol.unsavedChangesTitle")).toBeInTheDocument();
  return user;
}

function mountWorkbookDialogOwner() {
  const open = vi.fn();
  renderHook(() => useCreateRequest("workbooks", open));
  return open;
}

describe("NewProtocolForm leave guard", () => {
  it("leaves for the workbook dialog once the user agrees", async () => {
    const user = await createWorkbookFromDirtyWizard();
    expect(useRouter().push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "newProtocol.unsavedLeave" }));

    expect(useRouter().push).toHaveBeenCalledExactlyOnceWith("/en-US/platform/workbooks");
    expect(mountWorkbookDialogOwner()).toHaveBeenCalledTimes(1);
  });

  it("stays without leaving a workbook request behind", async () => {
    const user = await createWorkbookFromDirtyWizard();

    await user.click(screen.getByRole("button", { name: "newProtocol.unsavedStay" }));

    expect(useRouter().push).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(mountWorkbookDialogOwner()).not.toHaveBeenCalled();
  });
});
