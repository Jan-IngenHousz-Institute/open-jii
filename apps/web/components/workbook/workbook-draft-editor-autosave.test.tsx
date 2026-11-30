import { createMarkdownCell, createWorkbook } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, waitFor } from "@/test/test-utils";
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
  const { rerender } = render(
    <WorkbookDraftEditor id={workbook.id} initialCells={[cell]} canEdit name={workbook.name} />,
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
  } finally {
    unblock.resolve();
  }
});
