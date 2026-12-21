import {
  experimentDashboardQuery,
  useExperimentDashboard,
} from "@/hooks/experiment/useExperimentDashboard/useExperimentDashboard";
import {
  createExperimentAccess,
  createExperimentDashboard,
  createRichTextWidget,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import {
  act,
  assertExists,
  createTestQueryClient,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/test/test-utils";
import { CancelledError } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zUpdateExperimentDashboardBody } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { authClient, useSession } from "@repo/auth/client";

import { DashboardFormShell } from "./dashboard-form-shell";
import { getPendingDashboardCloseSave } from "./editor/hooks/use-dashboard-autosave";

const session = createSession();

beforeEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: session }));
  vi.mocked(authClient.getSession).mockResolvedValue({ data: session, error: null });
});

afterEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null });
});

function switchSession() {
  const incoming = createSession({ user: { id: "user-2" }, session: { id: "session-2" } });
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: incoming }));
  vi.mocked(authClient.getSession).mockResolvedValue({ data: incoming, error: null });
}

function setupDashboard() {
  const experimentId = crypto.randomUUID();
  const dashboard = createExperimentDashboard({ experimentId, name: "Original title" });
  const { id: dashboardId } = dashboard;
  let stored = dashboard;
  const detail = server.mount(contract.experiments.getExperimentDashboard, { body: () => stored });
  server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({
      experiment: { id: experimentId, status: "active" },
      isAdmin: true,
    }),
  });
  server.mount(contract.experiments.listExperimentVisualizations, { body: [] });
  server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });
  server.mount(contract.experiments.getExperimentTables, { body: [] });
  server.mount(contract.experiments.watchExperimentTables, { status: 404 });

  function DashboardRoute() {
    const { data, isLoading, error } = useExperimentDashboard(dashboardId, experimentId);
    return (
      <DashboardFormShell
        experimentId={experimentId}
        dashboardId={dashboardId}
        dashboard={data}
        isLoading={isLoading}
        error={error}
        initialMode="edit"
      >
        <p>Dashboard canvas</p>
      </DashboardFormShell>
    );
  }

  const queryClient = createTestQueryClient();
  const { rerender } = render(<DashboardRoute />, { queryClient });
  const { queryKey } = experimentDashboardQuery(dashboardId, experimentId, session.user.id);
  return {
    detail,
    queryClient,
    queryKey,
    getStored: () => stored,
    persist: (call: SpyCall) => {
      const { layout, ...update } = zUpdateExperimentDashboardBody.parse(call.body);
      stored = { ...stored, ...update, layout: { ...stored.layout, ...layout } };
      return stored;
    },
    leave: () => rerender(<></>),
    reopen: () => rerender(<DashboardRoute />),
    refetch: () => queryClient.refetchQueries({ queryKey, exact: true }),
    pendingClose: () => getPendingDashboardCloseSave(experimentId, dashboardId),
    rename: async (before: string, after: string) => {
      await screen.findByRole("button", { name: "ui.actions.done" });
      fireEvent.click(screen.getByText(before));
      const title = screen.getByDisplayValue(before);
      fireEvent.change(title, { target: { value: after } });
      fireEvent.keyDown(title, { key: "Enter" });
      await screen.findByText(after);
    },
  };
}

it("restores the latest saved title after a later dashboard read fails and recovers", async () => {
  const editor = setupDashboard();
  const closeSave = Promise.withResolvers<void>();
  const firstPatch = server.mount(contract.experiments.updateExperimentDashboard, {
    body: editor.persist,
    unblock: closeSave.promise,
  });

  try {
    await editor.rename("Original title", "First saved title");
    editor.leave();
    await waitFor(() => expect(firstPatch.called).toBe(true));
    editor.reopen();
    await screen.findByText("common.loading");
    act(() => closeSave.resolve());
    await screen.findByText("First saved title");

    const secondPatch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
    });
    await editor.rename("First saved title", "Second saved title");
    await waitFor(() => expect(secondPatch.body).toMatchObject({ name: "Second saved title" }), {
      timeout: 3_000,
    });
    await waitFor(() => expect(editor.queryClient.isMutating()).toBe(0));

    server.mount(contract.experiments.getExperimentDashboard, { status: 503 });
    await act(() => editor.refetch());
    await screen.findByRole("heading", { name: "errors.error" });
    expect(screen.queryByText("Dashboard canvas")).toBeNull();

    const recovered = { ...editor.getStored(), widgets: [createRichTextWidget()] };
    server.mount(contract.experiments.getExperimentDashboard, { body: recovered });
    await act(() => editor.refetch());
    expect(await screen.findByText("Dashboard canvas")).toBeInTheDocument();
    expect(screen.getByText("Second saved title")).toBeInTheDocument();

    await screen.findByRole("button", { name: "ui.actions.done" });
    const description = screen.getByPlaceholderText("form.descriptionPlaceholder");
    fireEvent.change(description, { target: { value: "New description" } });
    editor.leave();
    await waitFor(() =>
      expect(secondPatch.body).toMatchObject({
        name: "Second saved title",
        description: "New description",
        widgets: recovered.widgets,
      }),
    );
  } finally {
    closeSave.resolve();
  }
});

it.each(["error", "success"] as const)(
  "keeps a newer live read %s when the older close reload finishes",
  async (outcome) => {
    const editor = setupDashboard();
    const save = Promise.withResolvers<void>();
    const reload = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
      unblock: save.promise,
    });

    try {
      await editor.rename("Original title", "Saved on close");
      editor.leave();
      await waitFor(() => expect(patch.called).toBe(true));
      const pending = editor.pendingClose();
      assertExists(pending);
      editor.reopen();
      await screen.findByText("common.loading");
      await waitFor(() => expect(editor.detail.callCount).toBe(2));
      await waitFor(() => expect(editor.queryClient.isFetching()).toBe(0));

      const oldDetail = server.mount(contract.experiments.getExperimentDashboard, {
        body: editor.getStored,
        unblock: reload.promise,
      });
      act(() => save.resolve());
      await waitFor(() => expect(oldDetail.called).toBe(true));

      const latestDashboard = { ...editor.getStored(), name: "Latest from the server" };
      const newDetail = server.mount(
        contract.experiments.getExperimentDashboard,
        outcome === "error" ? { status: 503 } : { body: latestDashboard },
      );
      await act(() => editor.refetch());
      expect(newDetail.called).toBe(true);
      expect(editor.queryClient.getQueryState(editor.queryKey)?.status).toBe(outcome);

      await act(async () => {
        reload.resolve();
        await pending.dashboard.catch(() => undefined);
      });

      expect(editor.queryClient.getQueryState(editor.queryKey)?.status).toBe(outcome);
      if (outcome === "error") {
        expect(await screen.findByRole("heading", { name: "errors.error" })).toBeInTheDocument();
        expect(screen.queryByText("Dashboard canvas")).toBeNull();
      } else {
        expect(await screen.findByText(latestDashboard.name)).toBeInTheDocument();
        expect(editor.queryClient.getQueryData(editor.queryKey)).toEqual(latestDashboard);
      }
    } finally {
      save.resolve();
      reload.resolve();
    }
  },
);

it("discards the pending dashboard edit when the session changes", async () => {
  const editor = setupDashboard();
  const patch = server.mount(contract.experiments.updateExperimentDashboard, {
    body: editor.persist,
  });
  await editor.rename("Original title", "Draft from the outgoing session");
  switchSession();
  editor.reopen();

  const pending = editor.pendingClose();
  assertExists(pending);
  await expect(pending.dashboard).rejects.toThrow(CancelledError);
  expect(await screen.findByText("Original title")).toBeInTheDocument();
  expect(patch.callCount).toBe(0);
});

it("discards a close reload response when the session changes during the read", async () => {
  const editor = setupDashboard();
  const save = Promise.withResolvers<void>();
  const reload = Promise.withResolvers<void>();
  const patch = server.mount(contract.experiments.updateExperimentDashboard, {
    body: editor.persist,
    unblock: save.promise,
  });

  try {
    await editor.rename("Original title", "Saved on close");
    editor.leave();
    await waitFor(() => expect(patch.called).toBe(true));
    const pending = editor.pendingClose();
    assertExists(pending);
    const incoming = { ...editor.getStored(), name: "Dashboard for the incoming session" };
    const detail = server.mount(contract.experiments.getExperimentDashboard, {
      body: incoming,
      unblock: reload.promise,
    });
    act(() => save.resolve());
    await waitFor(() => expect(detail.called).toBe(true));

    switchSession();
    reload.resolve();
    await expect(pending.dashboard).rejects.toThrow(CancelledError);
    expect(editor.queryClient.getQueryData(editor.queryKey)).not.toEqual(incoming);
  } finally {
    save.resolve();
    reload.resolve();
  }
});
