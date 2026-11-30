import { useWorkbook } from "@/hooks/workbook/useWorkbook/useWorkbook";
import { orpc } from "@/lib/orpc";
import { createMarkdownCell, createWorkbookDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, fireEvent, render, screen, waitFor } from "@/test/test-utils";
import { expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

it("keeps a collaborator's cells when the post-save detail read confirms them", async () => {
  const cell = createMarkdownCell({ content: "<p>Original notes</p>", isCollapsed: false });
  const workbook = createWorkbookDetail({ cells: [cell] });
  const collapsed = { ...cell, isCollapsed: true };
  const collaboratorCell = { ...collapsed, content: "<p>Updated notes</p>" };
  const collaborator = {
    ...workbook,
    cells: [collaboratorCell],
    updatedAt: "2025-01-11T00:00:00.000Z",
  };
  let stored = workbook;
  const slowReply = Promise.withResolvers<void>();
  const firstPatch = server.mount(contract.workbooks.updateWorkbook, {
    body: { ...workbook, cells: [collapsed] },
    unblock: slowReply.promise,
  });
  const detail = server.mount(contract.workbooks.getWorkbook, { body: () => stored });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  const queryClient = createTestQueryClient();
  const queryKey = orpc.workbooks.getWorkbook.queryKey({ input: { id: workbook.id } });

  function Route() {
    const { data } = useWorkbook(workbook.id);
    if (!data) return null;
    return (
      <>
        <time>{data.updatedAt}</time>
        <WorkbookDraftEditor id={data.id} initialCells={data.cells} name={data.name} canEdit />
      </>
    );
  }

  render(<Route />, { queryClient });

  try {
    fireEvent.click(await screen.findByRole("button", { name: "Collapse cell" }));
    await waitFor(() => expect(firstPatch.body).toMatchObject({ cells: [collapsed] }), {
      timeout: 3_000,
    });
    stored = collaborator;
    await act(() => queryClient.refetchQueries({ queryKey, exact: true }));
    await screen.findByText(collaborator.updatedAt);

    act(() => slowReply.resolve());
    await waitFor(() => expect(detail.callCount).toBe(3));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(queryKey)?.cells).toEqual(collaborator.cells);

    const nextEdit = server.mount(contract.workbooks.updateWorkbook, { body: collaborator });
    fireEvent.click(screen.getByRole("button", { name: "Expand cell" }));
    await waitFor(() => expect(nextEdit.called).toBe(true), { timeout: 3_000 });
    expect(nextEdit.body).toMatchObject({ cells: [{ ...collaboratorCell, isCollapsed: false }] });
  } finally {
    slowReply.resolve();
  }
}, 10_000);
