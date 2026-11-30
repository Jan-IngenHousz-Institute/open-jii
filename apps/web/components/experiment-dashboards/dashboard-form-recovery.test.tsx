import {
  experimentDashboardQuery,
  useExperimentDashboard,
} from "@/hooks/experiment/useExperimentDashboard/useExperimentDashboard";
import {
  createExperimentAccess,
  createExperimentDashboard,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import {
  act,
  createTestQueryClient,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/test/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zUpdateExperimentDashboardBody } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { authClient, useSession } from "@repo/auth/client";

import { DashboardFormShell } from "./dashboard-form-shell";

const session = createSession();

beforeEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: session }));
  vi.mocked(authClient.getSession).mockResolvedValue({ data: session, error: null });
});

afterEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null });
});

function setupDashboard() {
  const experimentId = crypto.randomUUID();
  const dashboard = createExperimentDashboard({ experimentId, name: "Original title" });
  const { id: dashboardId } = dashboard;
  let stored = dashboard;
  server.mount(contract.experiments.getExperimentDashboard, { body: () => stored });
  server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({
      experiment: { id: experimentId, status: "active" },
      isAdmin: true,
    }),
  });
  server.mount(contract.experiments.listExperimentVisualizations, { body: [] });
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
    queryClient,
    getStored: () => stored,
    persist: (call: SpyCall) => {
      const { layout, ...update } = zUpdateExperimentDashboardBody.parse(call.body);
      stored = { ...stored, ...update, layout: { ...stored.layout, ...layout } };
      return stored;
    },
    leave: () => rerender(<></>),
    reopen: () => rerender(<DashboardRoute />),
    refetch: () => queryClient.refetchQueries({ queryKey, exact: true }),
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

    server.mount(contract.experiments.getExperimentDashboard, { body: editor.getStored });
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
      }),
    );
  } finally {
    closeSave.resolve();
  }
});
