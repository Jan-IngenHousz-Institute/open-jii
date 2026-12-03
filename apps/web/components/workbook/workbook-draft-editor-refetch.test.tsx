import { useWorkbook } from "@/hooks/workbook/useWorkbook/useWorkbook";
import { orpc } from "@/lib/orpc";
import { createMarkdownCell, createWorkbookDetail } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, fireEvent, render, screen, waitFor } from "@/test/test-utils";
import { expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import {
  zUpdateWorkbookRequestBody,
  zWorkbookDetail,
} from "@repo/api/domains/workbook/workbook.schema";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

function setupWorkbook(cell: WorkbookCell) {
  const workbook = createWorkbookDetail({ cells: [cell], createdBy: crypto.randomUUID() });
  const workbookId = workbook.id;
  let stored = workbook;
  const detail = server.mount(contract.workbooks.getWorkbook, { body: () => stored });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  const queryClient = createTestQueryClient();
  const queryKey = orpc.workbooks.getWorkbook.queryKey({ input: { id: workbookId } });

  function Route() {
    const { data } = useWorkbook(workbookId);
    if (!data) return null;
    return (
      <>
        <time>{data.updatedAt}</time>
        <WorkbookDraftEditor id={data.id} initialCells={data.cells} name={data.name} canEdit />
      </>
    );
  }

  render(<Route />, { queryClient });
  return {
    workbook,
    detail,
    queryClient,
    queryKey,
    getStored: () => stored,
    setStored: (next: typeof workbook) => {
      stored = next;
    },
    persist: ({ body }: SpyCall) => {
      stored = zWorkbookDetail.parse({ ...stored, ...zUpdateWorkbookRequestBody.parse(body) });
      return stored;
    },
  };
}

it("keeps a collaborator's cells when the post-save detail read confirms them", async () => {
  const cell = createMarkdownCell({ content: "<p>Original notes</p>", isCollapsed: false });
  const { workbook, detail, queryClient, queryKey, setStored, persist } = setupWorkbook(cell);
  const collapsed = { ...cell, isCollapsed: true };
  const collaboratorCell = { ...collapsed, content: "<p>Updated notes</p>" };
  const collaborator = {
    ...workbook,
    cells: [collaboratorCell],
    updatedAt: "2025-01-11T00:00:00.000Z",
  };
  const slowReply = Promise.withResolvers<void>();
  const firstPatch = server.mount(contract.workbooks.updateWorkbook, {
    body: { ...workbook, cells: [collapsed] },
    unblock: slowReply.promise,
  });

  try {
    fireEvent.click(await screen.findByRole("button", { name: "Collapse cell" }));
    await waitFor(() => expect(firstPatch.body).toMatchObject({ cells: [collapsed] }), {
      timeout: 3_000,
    });
    setStored(collaborator);
    await act(() => queryClient.refetchQueries({ queryKey, exact: true }));
    await screen.findByText(collaborator.updatedAt);

    act(() => slowReply.resolve());
    await waitFor(() => expect(detail.callCount).toBe(3));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(queryKey)?.cells).toEqual(collaborator.cells);

    const nextEdit = server.mount(contract.workbooks.updateWorkbook, { body: persist });
    fireEvent.click(screen.getByRole("button", { name: "Expand cell" }));
    await waitFor(() => expect(nextEdit.called).toBe(true), { timeout: 3_000 });
    expect(nextEdit.body).toMatchObject({ cells: [{ ...collaboratorCell, isCollapsed: false }] });
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  } finally {
    slowReply.resolve();
  }
}, 10_000);

it.each([
  { description: "with the same notes on the server", newerNotes: false },
  { description: "when a collaborator writes newer notes during the debounce", newerNotes: true },
])("does not save a re-adopted server copy $description", async ({ newerNotes }) => {
  const cell = createMarkdownCell({ content: "<p>Original notes</p>", isCollapsed: false });
  const { workbook, detail, queryClient, queryKey, getStored, setStored, persist } =
    setupWorkbook(cell);
  const expanded = { ...cell, content: "<p>Collaborator notes</p>" };
  const collapsed = { ...expanded, isCollapsed: true };
  const collaborator = { ...workbook, cells: [expanded] };
  const slowReply = Promise.withResolvers<void>();
  const firstPatch = server.mount(contract.workbooks.updateWorkbook, {
    body: { ...workbook, cells: [collapsed] },
    unblock: slowReply.promise,
  });

  try {
    await screen.findByText("Original notes", { selector: "p" });
    setStored(collaborator);
    await act(() => queryClient.refetchQueries({ queryKey, exact: true }));
    await screen.findByText("Collaborator notes", { selector: "p" });
    const adoptedCells = queryClient.getQueryData(queryKey)?.cells;

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("button", { name: "Collapse cell" }));
    expect(screen.getByRole("button", { name: "Expand cell" })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await waitFor(() => expect(firstPatch.body).toMatchObject({ cells: [collapsed] }));
    const extraPatch = server.mount(contract.workbooks.updateWorkbook, {
      body: persist,
    });

    act(() => slowReply.resolve());
    await waitFor(() => expect(detail.callCount).toBe(3));
    await screen.findByRole("button", { name: "Collapse cell" });
    expect(queryClient.getQueryData(queryKey)?.cells).toBe(adoptedCells);

    if (newerNotes) {
      setStored({ ...collaborator, cells: [{ ...expanded, content: "<p>Newer notes</p>" }] });
    }
    const expectedCells = getStored().cells;
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    expect.soft(firstPatch.callCount + extraPatch.callCount).toBe(1);
    expect(getStored().cells).toEqual(expectedCells);
  } finally {
    slowReply.resolve();
    vi.useRealTimers();
  }
});
