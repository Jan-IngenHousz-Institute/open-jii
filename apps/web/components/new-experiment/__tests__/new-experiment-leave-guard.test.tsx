import { CommandPalette } from "@/components/command/command-palette";
import { ListDepartureProvider } from "@/components/navigation/list-departure/list-departure";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { createUserProfile, createWorkbook } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, renderHook, screen, userEvent, waitFor } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { NewExperimentForm } from "../new-experiment";

beforeEach(() => {
  vi.mocked(useRouter().push).mockClear();
  server.mount(contract.workbooks.listWorkbooks, {
    body: [createWorkbook({ id: "wb-1", name: "Field Study Workbook" })],
  });
  server.mount(contract.organizations.listMyOrganizations, { body: [] });
  server.mount(contract.users.getUserProfile, {
    body: createUserProfile({ firstName: "Ada", lastName: "Lovelace" }),
  });
});
afterEach(() => sessionStorage.clear());

function renderWizard() {
  const user = userEvent.setup();
  render(
    <ListDepartureProvider>
      <NewExperimentForm />
      <CommandPalette locale="en-US" />
    </ListDepartureProvider>,
  );
  return user;
}

async function chooseCreateWorkbookFromPalette(user: ReturnType<typeof userEvent.setup>) {
  act(() => {
    window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
  });
  await user.click(await screen.findByText("commandPalette.entries.createWorkbook"));
}

async function createWorkbookFromDirtyWizard() {
  const user = renderWizard();
  await user.type(screen.getByRole("textbox", { name: "newExperiment.name" }), "Dirty form");
  await chooseCreateWorkbookFromPalette(user);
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

  it("counts a picked workbook as unsaved work", async () => {
    const user = renderWizard();
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByText("Field Study Workbook"));

    await chooseCreateWorkbookFromPalette(user);

    expect(await screen.findByText("experiments.unsavedChangesTitle")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("asks again after a create that failed", async () => {
    const createSpy = server.mount(contract.experiments.createExperiment, { status: 500 });
    const user = renderWizard();
    fireEvent.change(await screen.findByRole("textbox", { name: "newExperiment.name" }), {
      target: { value: "Photosynthesis Run" },
    });
    for (let step = 0; step < 3; step++) {
      await user.click(screen.getByRole("button", { name: /experiments\.next/i }));
    }
    await user.click(await screen.findByRole("button", { name: /experiments\.(submit|create)/i }));
    await waitFor(() => expect(createSpy.called).toBe(true));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /experiments\.(submit|create)/i })).toBeEnabled(),
    );

    await chooseCreateWorkbookFromPalette(user);

    expect(await screen.findByText("experiments.unsavedChangesTitle")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalled();
  });
});
