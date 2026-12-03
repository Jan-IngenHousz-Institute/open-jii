import { createMarkdownCell, createWorkbook } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, fireEvent, render, screen, waitFor } from "@/test/test-utils";
import { expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

it("saves an undo queued during autosave instead of adopting a concurrent server copy", async () => {
  const cell = createMarkdownCell({ content: "<p>Original notes</p>", isCollapsed: false });
  const workbook = createWorkbook({ cells: [cell] });
  const collapsedCell = { ...cell, isCollapsed: true };
  const unblock = Promise.withResolvers<void>();
  const firstSave = server.mount(contract.workbooks.updateWorkbook, {
    body: { ...workbook, cells: [collapsedCell] },
    unblock: unblock.promise,
  });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  const queryClient = createTestQueryClient();
  const { rerender } = render(
    <WorkbookDraftEditor id={workbook.id} initialCells={[cell]} canEdit name={workbook.name} />,
    { queryClient },
  );

  try {
    fireEvent.click(screen.getByRole("button", { name: "Collapse cell" }));
    await waitFor(() => expect(firstSave.body).toMatchObject({ cells: [collapsedCell] }), {
      timeout: 3_000,
    });
    fireEvent.click(screen.getByRole("button", { name: "Expand cell" }));
    rerender(
      <WorkbookDraftEditor
        id={workbook.id}
        initialCells={[{ ...cell, content: "<p>Notes from another editor</p>" }]}
        canEdit
        name={workbook.name}
      />,
    );

    expect(screen.getByText("Original notes", { selector: "p" })).toBeInTheDocument();
    const undoSave = server.mount(contract.workbooks.updateWorkbook, { body: workbook });
    act(() => unblock.resolve());
    await waitFor(() => expect(undoSave.body).toMatchObject({ cells: [cell] }));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.getByText("Original notes", { selector: "p" })).toBeVisible();
  } finally {
    unblock.resolve();
  }
});

it("adopts the concurrent server copy after the in-flight save fails and the editor has undone the change", async () => {
  const cell = createMarkdownCell({ content: "<p>Original notes</p>", isCollapsed: false });
  const workbook = createWorkbook({ cells: [cell] });
  const unblock = Promise.withResolvers<void>();
  const patch = server.mount(contract.workbooks.updateWorkbook, {
    status: 503,
    unblock: unblock.promise,
  });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  const queryClient = createTestQueryClient();
  const { rerender } = render(
    <WorkbookDraftEditor id={workbook.id} initialCells={[cell]} canEdit name={workbook.name} />,
    { queryClient },
  );

  try {
    fireEvent.click(screen.getByRole("button", { name: "Collapse cell" }));
    await waitFor(() => expect(patch.called).toBe(true), { timeout: 3_000 });
    fireEvent.click(screen.getByRole("button", { name: "Expand cell" }));
    rerender(
      <WorkbookDraftEditor
        id={workbook.id}
        initialCells={[{ ...cell, content: "<p>Notes from another editor</p>" }]}
        canEdit
        name={workbook.name}
      />,
    );
    expect(screen.getByText("Original notes", { selector: "p" })).toBeInTheDocument();

    act(() => unblock.resolve());
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    await waitFor(
      () =>
        expect(screen.queryByText("Notes from another editor", { selector: "p" })).toBeVisible(),
      { onTimeout: (error) => error },
    );
    expect(patch.callCount).toBe(1);
  } finally {
    unblock.resolve();
  }
});
