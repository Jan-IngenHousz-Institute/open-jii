import { experimentAccessQuery } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import {
  experimentDashboardQuery,
  useExperimentDashboard,
} from "@/hooks/experiment/useExperimentDashboard/useExperimentDashboard";
import { orpc } from "@/lib/orpc";
import {
  createExperimentAccess,
  createExperimentDashboard,
  createRichTextWidget,
  createSession,
  createUseSessionResult,
  createVisualization,
  createVisualizationWidget,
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
  userEvent,
  waitFor,
} from "@/test/test-utils";
import { CancelledError, onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { useFormContext, useWatch } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zUpdateExperimentDashboardBody } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { authClient, useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { DashboardFormShell } from "./dashboard-form-shell";
import type { DashboardFormValues } from "./dashboard-form-shell";
import { useDashboardMode } from "./dashboard-mode-context";
import { useDashboardCopySave } from "./editor/context/dashboard-copy-save-context";
import { useDashboardEditor } from "./editor/context/dashboard-editor-context";
import { getPendingDashboardCloseSave } from "./editor/hooks/use-dashboard-autosave";

// Replace the heavy layout body with a probe that pulls form state out of
// context. This isolates form-shell's responsibility: setting defaults and
// wiring providers.
vi.mock("./dashboard-layout-content", () => ({
  DashboardLayoutContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="layout">
      <FormProbe />
      {children}
    </div>
  ),
}));

function FormProbe() {
  const form = useFormContext<DashboardFormValues>();
  const values = useWatch({ control: form.control });
  const { mode } = useDashboardMode();
  return (
    <div>
      <span data-testid="probe-name">{values.name}</span>
      <span data-testid="probe-desc">{values.description ?? ""}</span>
      <span data-testid="probe-widgets">{values.widgets?.length}</span>
      <span data-testid="probe-mode">{mode}</span>
    </div>
  );
}

const dashboardSession = createSession();

beforeEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: dashboardSession }));
  vi.mocked(authClient.getSession).mockResolvedValue({ data: dashboardSession, error: null });
});

afterEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null });
});

describe("DashboardFormShell", () => {
  it.each(["stale", "published"] as const)(
    "enables chart duplication for a %s experiment admin",
    async (status) => {
      server.mount(contract.experiments.getExperimentAccess, {
        body: createExperimentAccess({ experiment: { id: "exp-1", status }, isAdmin: true }),
      });
      const dashboard = createExperimentDashboard();
      function CopyAvailability() {
        const recovery = useDashboardCopySave();
        return <button disabled={!recovery?.enabled}>Duplicate</button>;
      }
      render(
        <DashboardFormShell
          experimentId="exp-1"
          dashboardId={dashboard.id}
          dashboard={dashboard}
          initialMode="edit"
        >
          <CopyAvailability />
        </DashboardFormShell>,
      );
      await waitFor(() => expect(screen.getByRole("button", { name: "Duplicate" })).toBeEnabled());
    },
  );

  it("refreshes access after a forbidden copy save and links to the archived chart", async () => {
    const user = userEvent.setup();
    const original = createVisualization({ id: "source" });
    const copy = createVisualization({ id: "copy" });
    const widget = createVisualizationWidget({
      config: { visualizationId: original.id, showTitle: true, showDescription: false },
    });
    const dashboard = createExperimentDashboard({ widgets: [widget] });
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        experiment: { id: "exp-1", status: "active" },
        isAdmin: true,
      }),
    });
    server.mount(contract.experiments.getExperimentVisualization, { body: original });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [original] });
    const create = server.mount(contract.experiments.createExperimentVisualization, { body: copy });
    const attachment = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 403,
      body: { defined: false, code: "FORBIDDEN", status: 403, message: "Experiment is archived" },
      unblock: attachment.promise,
    });

    function CopyActions() {
      const { selectWidget } = useDashboardEditor();
      const recovery = useDashboardCopySave();
      return (
        <>
          <button onClick={() => selectWidget(widget.id)}>Select chart</button>
          <button
            disabled={!recovery?.enabled || recovery.duplicateDisabled}
            onClick={() => void recovery?.duplicateSelectedChart()}
          >
            Duplicate
          </button>
          {recovery?.retryAvailable && <button onClick={recovery.retry}>Retry saving copy</button>}
        </>
      );
    }

    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="edit"
      >
        <CopyActions />
      </DashboardFormShell>,
    );
    const duplicate = screen.getByRole("button", { name: "Duplicate" });
    await user.click(screen.getByRole("button", { name: "Select chart" }));
    await waitFor(() => expect(duplicate).toBeEnabled());
    await user.click(duplicate);
    await waitFor(() => expect(patch.callCount).toBe(1));
    expect(create.callCount).toBe(1);

    const refresh = Promise.withResolvers<void>();
    const archivedAccess = server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        experiment: { id: "exp-1", status: "archived" },
        isAdmin: true,
      }),
      unblock: refresh.promise,
    });
    vi.mocked(toast).mockReturnValueOnce({ id: "copy-error", dismiss: vi.fn(), update: vi.fn() });
    const retryToast = { title: "editor.inspector.copySaveFailed" };
    act(() => attachment.resolve());
    try {
      await waitFor(() => expect(archivedAccess.called).toBe(true), { timeout: 1500 });
      expect(screen.queryByRole("button", { name: "Retry saving copy" })).toBeNull();
      expect(toast).not.toHaveBeenCalledWith(expect.objectContaining(retryToast));
    } finally {
      act(() => refresh.resolve());
    }

    await waitFor(() => {
      const action = vi
        .mocked(toast)
        .mock.calls.find(
          ([value]) => value.title === "editor.inspector.copyNotAttached",
        )?.[0].action;
      assertExists(action);
      expect(action.props).toMatchObject({
        children: {
          props: { href: "/en-US/platform/experiments-archive/exp-1/analysis/visualizations/copy" },
        },
      });
    });
    expect(screen.getByTestId("probe-mode")).toHaveTextContent("view");
    expect(screen.queryByRole("button", { name: "Retry saving copy" })).toBeNull();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining(retryToast));
    expect(patch.callCount).toBe(1);
  });

  it("populates the form with the dashboard's name as the default", () => {
    const dashboard = createExperimentDashboard({ name: "Daily" });
    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="view"
      >
        <div data-testid="child" />
      </DashboardFormShell>,
    );
    expect(screen.getByTestId("probe-name")).toHaveTextContent("Daily");
  });

  it("normalizes a null description to an empty string default", () => {
    const dashboard = createExperimentDashboard({ description: null });
    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="view"
      >
        <div />
      </DashboardFormShell>,
    );
    expect(screen.getByTestId("probe-desc")).toHaveTextContent("");
  });

  it("preserves widgets from the source dashboard in the form defaults", () => {
    const dashboard = createExperimentDashboard({
      widgets: [createRichTextWidget(), createRichTextWidget()],
    });
    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="view"
      >
        <div />
      </DashboardFormShell>,
    );
    expect(screen.getByTestId("probe-widgets")).toHaveTextContent("2");
  });

  it("propagates the initial edit mode after experiment access is granted", async () => {
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        experiment: { id: "exp-1", status: "active" },
        isAdmin: true,
      }),
    });
    const dashboard = createExperimentDashboard();
    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="edit"
      >
        <div />
      </DashboardFormShell>,
    );
    await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
  });

  it("renders children inside the layout body", () => {
    const dashboard = createExperimentDashboard();
    render(
      <DashboardFormShell
        experimentId="exp-1"
        dashboardId={dashboard.id}
        dashboard={dashboard}
        initialMode="view"
      >
        <span data-testid="child">canvas</span>
      </DashboardFormShell>,
    );
    expect(screen.getByTestId("child")).toBeInTheDocument();
  });
});

function setupDashboardReopen() {
  const user = userEvent.setup();
  const experimentId = crypto.randomUUID();
  const original = createVisualization({ id: crypto.randomUUID(), experimentId });
  const copy = createVisualization({ id: crypto.randomUUID(), experimentId });
  const source = createVisualizationWidget({
    config: { visualizationId: original.id, showTitle: true, showDescription: false },
  });
  const notes = createRichTextWidget({ layout: { col: 0, row: 4, colSpan: 6, rowSpan: 2 } });
  const dashboard = createExperimentDashboard({ experimentId, widgets: [source, notes] });
  let stored = dashboard;

  server.mount(contract.experiments.getExperimentDashboard, { body: () => stored });
  server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({
      experiment: { id: experimentId, status: "active" },
      isAdmin: true,
    }),
  });
  server.mount(contract.experiments.getExperimentVisualization, { body: original });
  server.mount(contract.experiments.listExperimentVisualizations, { body: [original] });
  server.mount(contract.experiments.createExperimentVisualization, { body: copy });

  function persist(call: SpyCall) {
    const { name = stored.name, widgets = stored.widgets } = zUpdateExperimentDashboardBody.parse(
      call.body,
    );
    stored = { ...stored, name, widgets };
    return stored;
  }

  function EditActions() {
    const form = useFormContext<DashboardFormValues>();
    const { selectWidget } = useDashboardEditor();
    const recovery = useDashboardCopySave();
    return (
      <>
        <input aria-label="Dashboard name" {...form.register("name")} />
        <button onClick={() => selectWidget(source.id)}>Select chart</button>
        <button
          disabled={!recovery?.enabled || recovery.duplicateDisabled}
          onClick={() => void recovery?.duplicateSelectedChart()}
        >
          Duplicate
        </button>
        <button
          disabled={!recovery?.enabled}
          onClick={() => {
            form.setValue(
              "widgets",
              form.getValues("widgets").filter(({ id }) => id !== notes.id),
            );
          }}
        >
          Delete notes
        </button>
      </>
    );
  }

  function DashboardRoute() {
    const { data, isLoading, error } = useExperimentDashboard(dashboard.id, experimentId);
    return (
      <DashboardFormShell
        experimentId={experimentId}
        dashboardId={dashboard.id}
        dashboard={data}
        isLoading={isLoading}
        error={error}
        initialMode="edit"
      >
        <EditActions />
      </DashboardFormShell>
    );
  }

  const queryClient = createTestQueryClient();
  const { rerender } = render(<DashboardRoute />, { queryClient });
  function replace({ warm = true } = {}) {
    const incomingCache = createTestQueryClient();
    if (warm) {
      incomingCache.setQueryData(
        experimentDashboardQuery(dashboard.id, experimentId, dashboardSession.user.id).queryKey,
        stored,
      );
    }
    rerender(
      <QueryClientProvider key="new-locale" client={incomingCache}>
        <DashboardRoute />
      </QueryClientProvider>,
    );
  }
  async function duplicateChart() {
    await user.click(screen.getByRole("button", { name: "Select chart" }));
    const duplicate = screen.getByRole("button", { name: "Duplicate" });
    await waitFor(() => expect(duplicate).toBeEnabled());
    await user.click(duplicate);
  }

  return {
    copy,
    queryClient,
    notes,
    source,
    experimentId,
    persist,
    replace,
    leave: () => rerender(<></>),
    reopen: () => rerender(<DashboardRoute />),
    getStored: () => stored,
    duplicateChart,
    deleteNotes: async () => {
      const remove = screen.getByRole("button", { name: "Delete notes" });
      await waitFor(() => expect(remove).toBeEnabled());
      await user.click(remove);
    },
  };
}

describe("DashboardFormShell reopen while saving", () => {
  const editActions = [
    { action: "Duplicate", count: 3, run: "duplicateChart" },
    { action: "Delete notes", count: 1, run: "deleteNotes" },
  ] as const;
  it.each(
    (["separate commits", "one commit"] as const).flatMap((transition) =>
      editActions.map((edit) => ({ ...edit, transition })),
    ),
  )(
    "preserves edits made after reopening the dashboard in $transition ($action)",
    async ({ action, count, run, transition }) => {
      const editor = setupDashboardReopen();
      const closeSave = Promise.withResolvers<void>();
      const closeSaved = Promise.withResolvers<void>();
      const oldPatch = server.mount(contract.experiments.updateExperimentDashboard, {
        unblock: closeSave.promise,
        body: (call: SpyCall) => {
          const saved = editor.persist(call);
          closeSaved.resolve();
          return saved;
        },
      });

      try {
        await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
        fireEvent.change(screen.getByRole("textbox", { name: "Dashboard name" }), {
          target: { value: "Renamed on close" },
        });
        if (transition === "one commit") editor.replace();
        else editor.leave();
        await waitFor(() => expect(oldPatch.callCount).toBe(1), { timeout: 1200 });
        expect(oldPatch.body).toMatchObject({
          name: "Renamed on close",
          widgets: [
            expect.objectContaining({ id: editor.source.id }),
            expect.objectContaining({ id: editor.notes.id }),
          ],
        });

        const newPatch = server.mount(contract.experiments.updateExperimentDashboard, {
          body: editor.persist,
        });
        if (transition === "separate commits") editor.reopen();

        // If the form opens early, let the new edit reach the server ahead of the old PATCH.
        const reopened = await screen.findByText(/^(common.loading|edit)$/);
        const openedEarly = reopened.textContent === "edit";
        if (openedEarly) {
          await editor[run]();
          await waitFor(() => expect(editor.getStored().widgets).toHaveLength(count), {
            timeout: 2000,
          });
        } else {
          expect(screen.queryByRole("button", { name: action })).toBeNull();
          expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();
        }

        await act(async () => {
          closeSave.resolve();
          await closeSaved.promise;
        });
        if (!openedEarly) {
          expect(await screen.findByRole("textbox", { name: "Dashboard name" })).toHaveValue(
            "Renamed on close",
          );
          await editor[run]();
        }

        await waitFor(() => expect(editor.getStored().widgets).toHaveLength(count), {
          timeout: 2000,
        });
        expect(newPatch.callCount).toBe(1);
        expect(editor.getStored().name).toBe("Renamed on close");
        if (run === "duplicateChart") {
          const chartIds = editor
            .getStored()
            .widgets.filter((widget) => widget.type === "visualization")
            .map((widget) => widget.config.visualizationId);
          expect(chartIds).toContain(editor.copy.id);
        } else {
          expect(editor.getStored().widgets[0]?.id).toBe(editor.source.id);
        }
      } finally {
        closeSave.resolve();
      }
    },
  );

  it.each([true, false])(
    "offers the copy during an offline save and waits for a reload (warm cache %s)",
    async (warm) => {
      const editor = setupDashboardReopen();
      const patch = server.mount(contract.experiments.updateExperimentDashboard, {
        body: editor.persist,
      });
      const reload = Promise.withResolvers<void>();

      try {
        await screen.findByRole("textbox", { name: "Dashboard name" });
        await editor.duplicateChart();
        await waitFor(() => expect(screen.getByTestId("probe-widgets")).toHaveTextContent("3"));

        vi.useFakeTimers();
        act(() => {
          onlineManager.setOnline(false);
          editor.replace({ warm });
        });
        expect(
          editor.queryClient
            .getMutationCache()
            .getAll()
            .some(({ state }) => state.isPaused),
        ).toBe(true);
        expect(screen.getByText("common.loading")).toBeInTheDocument();

        await act(() => vi.advanceTimersByTimeAsync(10_000));
        expect(screen.getByRole("status")).toHaveTextContent("ui.messages.saveStillInProgress");
        expect(
          screen.getByRole("link", { name: "editor.inspector.openChartCopy" }),
        ).toHaveAttribute(
          "href",
          `/en-US/platform/experiments/${editor.experimentId}/analysis/visualizations/${editor.copy.id}`,
        );
        expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Duplicate" })).toBeNull();
        expect(patch.callCount).toBe(0);
        vi.useRealTimers();

        const detail = server.mount(contract.experiments.getExperimentDashboard, {
          body: editor.getStored,
          unblock: reload.promise,
        });
        act(() => onlineManager.setOnline(true));
        await waitFor(() => {
          expect(editor.getStored().widgets).toHaveLength(3);
          expect(detail.called).toBe(true);
        });
        expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();

        act(() => reload.resolve());
        expect(await screen.findByTestId("probe-widgets")).toHaveTextContent("3");
        expect(screen.queryByRole("status")).toBeNull();
        expect(patch.callCount).toBe(1);
      } finally {
        vi.useRealTimers();
        onlineManager.setOnline(true);
        reload.resolve();
      }
    },
  );

  it("discards the pending dashboard edit when the session changes", async () => {
    const editor = setupDashboardReopen();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
    });
    const incomingSession = createSession({
      user: { id: "user-2" },
      session: { id: "session-2" },
    });

    await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
    const name = await screen.findByRole("textbox", { name: "Dashboard name" });
    fireEvent.change(name, { target: { value: "Draft from the outgoing session" } });
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: incomingSession }));
    vi.mocked(authClient.getSession).mockResolvedValue({ data: incomingSession, error: null });
    editor.reopen();

    await waitFor(() => expect(editor.queryClient.isMutating()).toBe(0));
    const reopenedName = await screen.findByRole("textbox", { name: "Dashboard name" });
    expect(reopenedName).toHaveValue(editor.getStored().name);
    expect(reopenedName).not.toHaveValue("Draft from the outgoing session");
    expect(patch.callCount).toBe(0);
  });

  it.each(["sign-out", "account switch"] as const)(
    "keeps a failed copy private after %s",
    async (transition) => {
      const editor = setupDashboardReopen();
      const release = Promise.withResolvers<void>();
      const patch = server.mount(contract.experiments.updateExperimentDashboard, {
        status: 500,
        unblock: release.promise,
      });

      try {
        await screen.findByRole("textbox", { name: "Dashboard name" });
        await editor.duplicateChart();
        await waitFor(() => expect(patch.callCount).toBe(1));
        editor.leave();

        const session =
          transition === "sign-out"
            ? null
            : createSession({ user: { id: "user-2" }, session: { id: "session-2" } });
        vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: session }));
        vi.mocked(authClient.getSession).mockResolvedValue({ data: session, error: null });
        const unexpectedAccess = server.mount(contract.experiments.getExperimentAccess, {
          status: 403,
        });
        const previousDetail = server.mount(contract.experiments.getExperimentDashboard, {
          body: editor.getStored,
        });

        const pending = getPendingDashboardCloseSave(editor.experimentId, editor.getStored().id);
        assertExists(pending);
        act(() => release.resolve());
        await expect(pending.dashboard).rejects.toThrow(CancelledError);
        expect(previousDetail.called).toBe(false);
        expect(unexpectedAccess.callCount).toBe(0);
        expect(toast).not.toHaveBeenCalled();

        if (session) {
          const ownDashboard = { ...editor.getStored(), name: "Dashboard for user 2" };
          const ownDetail = server.mount(contract.experiments.getExperimentDashboard, {
            body: ownDashboard,
          });
          editor.reopen();
          expect(await screen.findByRole("textbox", { name: "Dashboard name" })).toHaveValue(
            ownDashboard.name,
          );
          expect(ownDetail.called).toBe(true);
        }
        expect(toast).not.toHaveBeenCalled();
      } finally {
        release.resolve();
      }
    },
  );

  it("discards a close reload response when the session changes during the read", async () => {
    const editor = setupDashboardReopen();
    const save = Promise.withResolvers<void>();
    const reload = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
      unblock: save.promise,
    });

    try {
      await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
      const name = await screen.findByRole("textbox", { name: "Dashboard name" });
      fireEvent.change(name, { target: { value: "Renamed on close" } });
      editor.leave();
      await waitFor(() => expect(patch.called).toBe(true));
      const dashboard = editor.getStored();
      const pending = getPendingDashboardCloseSave(editor.experimentId, dashboard.id);
      assertExists(pending);
      const detail = server.mount(contract.experiments.getExperimentDashboard, {
        body: { ...dashboard, name: "Dashboard for the incoming session" },
        unblock: reload.promise,
      });
      act(() => save.resolve());
      await waitFor(() => expect(detail.called).toBe(true));

      const { queryKey } = experimentDashboardQuery(
        dashboard.id,
        editor.experimentId,
        dashboardSession.user.id,
      );
      const incomingSession = createSession({
        user: { id: "user-2" },
        session: { id: "session-2" },
      });
      vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: incomingSession }));
      vi.mocked(authClient.getSession).mockResolvedValue({ data: incomingSession, error: null });
      reload.resolve();
      await expect(pending.dashboard).rejects.toThrow(CancelledError);
      expect(editor.queryClient.getQueryData(queryKey)).not.toEqual(
        expect.objectContaining({ name: "Dashboard for the incoming session" }),
      );
    } finally {
      save.resolve();
      reload.resolve();
    }
  });

  it("offers the chart copy after its save fails on close and the dashboard reopens", async () => {
    const editor = setupDashboardReopen();
    const closeSave = Promise.withResolvers<void>();
    const oldPatch = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 500,
      body: { defined: false, code: "INTERNAL_SERVER_ERROR", status: 500, message: "Save failed" },
      unblock: closeSave.promise,
    });

    try {
      await screen.findByRole("textbox", { name: "Dashboard name" });
      await editor.duplicateChart();
      await waitFor(() => expect(screen.getByTestId("probe-widgets")).toHaveTextContent("3"));
      editor.leave();
      await waitFor(() => expect(oldPatch.callCount).toBe(1), { timeout: 1200 });
      editor.reopen();
      await screen.findByText("common.loading", {}, { timeout: 1000 });
      expect(screen.queryByRole("button", { name: "Duplicate" })).toBeNull();

      act(() => closeSave.resolve());
      await waitFor(() => {
        const action = vi
          .mocked(toast)
          .mock.calls.find(
            ([value]) => value.title === "editor.inspector.copyNotAttached",
          )?.[0].action;
        assertExists(action);
        expect(action.props).toMatchObject({
          children: {
            props: {
              href: `/en-US/platform/experiments/${editor.experimentId}/analysis/visualizations/${editor.copy.id}`,
            },
          },
        });
      });
      expect(await screen.findByTestId("probe-widgets")).toHaveTextContent("2");
      expect(oldPatch.callCount).toBe(1);
    } finally {
      closeSave.resolve();
    }
  });

  it("drops pending copy recovery when the same account signs in to a new session", async () => {
    const editor = setupDashboardReopen();
    const closeSave = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 500,
      unblock: closeSave.promise,
    });
    const getSession = vi.mocked(authClient.getSession);
    const listCharts = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [],
    });
    const unrelatedRead = orpc.experiments.listExperimentVisualizations.queryOptions({
      input: { id: "other-experiment" },
    });

    try {
      await screen.findByRole("textbox", { name: "Dashboard name" });
      await editor.duplicateChart();
      await waitFor(() => expect(screen.getByTestId("probe-widgets")).toHaveTextContent("3"));
      editor.leave();
      await waitFor(() => expect(patch.callCount).toBe(1));
      getSession.mockResolvedValue({
        data: createSession({ session: { id: "session-2" } }),
        error: null,
      });
      const pending = getPendingDashboardCloseSave(editor.experimentId, editor.getStored().id);
      assertExists(pending);
      act(() => closeSave.resolve());
      await expect(pending.dashboard).rejects.toThrow(CancelledError);
      const priorVerifications = getSession.mock.calls.length;
      const priorReads = listCharts.callCount;

      for (let i = 0; i < 3; i++) {
        await editor.queryClient.fetchQuery(unrelatedRead);
      }
      expect(listCharts.callCount - priorReads).toBe(3);
      expect(getSession).toHaveBeenCalledTimes(priorVerifications);
      expect(toast).not.toHaveBeenCalled();
    } finally {
      getSession.mockResolvedValue({ data: null, error: null });
      await waitFor(() => expect(editor.queryClient.isFetching()).toBe(0));
      closeSave.resolve();
    }
  });

  it.each([
    { responses: "403", failAgain: false },
    { responses: "403 followed by 503", failAgain: true },
  ])(
    "hides copy links after access returns $responses until a successful read",
    async ({ failAgain }) => {
      const editor = setupDashboardReopen();
      const closeSave = Promise.withResolvers<void>();
      const detailReload = Promise.withResolvers<void>();
      const patch = server.mount(contract.experiments.updateExperimentDashboard, {
        status: 500,
        unblock: closeSave.promise,
      });

      try {
        await screen.findByRole("textbox", { name: "Dashboard name" });
        await editor.duplicateChart();
        await waitFor(() => expect(screen.getByTestId("probe-widgets")).toHaveTextContent("3"));
        editor.leave();
        await waitFor(() => expect(patch.callCount).toBe(1));
        server.mount(contract.experiments.getExperimentDashboard, {
          body: editor.getStored,
          unblock: detailReload.promise,
        });
        server.mount(contract.experiments.getExperimentAccess, { status: 403 });
        const accessQuery = {
          ...experimentAccessQuery(orpc, dashboardSession.user.id, editor.experimentId),
          gcTime: Infinity,
          retry: false,
        };
        await expect(editor.queryClient.fetchQuery(accessQuery)).rejects.toMatchObject({
          status: 403,
        });
        if (failAgain) {
          server.mount(contract.experiments.getExperimentAccess, { status: 503 });
          await expect(editor.queryClient.fetchQuery(accessQuery)).rejects.toMatchObject({
            status: 503,
          });
        }

        vi.useFakeTimers();
        editor.reopen();
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        expect(screen.getByRole("status")).toHaveTextContent("ui.messages.saveStillInProgress");
        expect
          .soft(screen.queryByRole("link", { name: "editor.inspector.openChartCopy" }))
          .toBeNull();
        vi.useRealTimers();

        act(() => closeSave.resolve());
        const recovery = await waitFor(() => {
          const call = vi
            .mocked(toast)
            .mock.calls.find(([value]) => value.title === "editor.inspector.copyNotAttached");
          assertExists(call);
          return call[0];
        });
        expect.soft(recovery.action).toBeUndefined();

        server.mount(contract.experiments.getExperimentAccess, {
          body: createExperimentAccess({
            experiment: { id: editor.experimentId, status: "active" },
          }),
        });
        await act(async () => {
          await editor.queryClient.fetchQuery(accessQuery);
        });
        expect(
          await screen.findByRole("link", { name: "editor.inspector.openChartCopy" }),
        ).toHaveAttribute(
          "href",
          `/en-US/platform/experiments/${editor.experimentId}/analysis/visualizations/${editor.copy.id}`,
        );
        act(() => detailReload.resolve());
        await screen.findByRole("textbox", { name: "Dashboard name" });
      } finally {
        vi.useRealTimers();
        closeSave.resolve();
        detailReload.resolve();
      }
    },
  );

  it("offers an unattached chart after the originating session reconnects with a refreshed token", async () => {
    const editor = setupDashboardReopen();
    const closeSave = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 503,
      unblock: closeSave.promise,
    });
    const getSession = vi.mocked(authClient.getSession);

    try {
      await screen.findByRole("textbox", { name: "Dashboard name" });
      await editor.duplicateChart();
      await waitFor(() => expect(screen.getByTestId("probe-widgets")).toHaveTextContent("3"));
      editor.leave();
      await waitFor(() => expect(patch.callCount).toBe(1));

      getSession.mockClear();
      getSession.mockRejectedValue(new TypeError("Failed to fetch"));
      act(() => {
        onlineManager.setOnline(false);
        closeSave.resolve();
      });
      await waitFor(() => expect(getSession).toHaveBeenCalled());
      expect(toast).not.toHaveBeenCalled();

      getSession.mockResolvedValue({
        data: createSession({ session: { token: "refreshed-token" } }),
        error: null,
      });
      act(() => onlineManager.setOnline(true));
      await waitFor(
        () => {
          const action = vi
            .mocked(toast)
            .mock.calls.find(
              ([value]) => value.title === "editor.inspector.copyNotAttached",
            )?.[0].action;
          assertExists(action);
          expect(action.props).toMatchObject({
            children: {
              props: {
                href: `/en-US/platform/experiments/${editor.experimentId}/analysis/visualizations/${editor.copy.id}`,
              },
            },
          });
        },
        { timeout: 1500 },
      );
    } finally {
      onlineManager.setOnline(true);
      closeSave.resolve();
    }
  });

  it("shows a later dashboard read error after reopening the editor", async () => {
    const editor = setupDashboardReopen();
    const closeSave = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
      unblock: closeSave.promise,
    });

    try {
      await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
      const name = await screen.findByRole("textbox", { name: "Dashboard name" });
      fireEvent.change(name, { target: { value: "Renamed on close" } });
      editor.leave();
      await waitFor(() => expect(patch.called).toBe(true));
      editor.reopen();
      await screen.findByText("common.loading");
      act(() => closeSave.resolve());
      expect(await screen.findByRole("textbox", { name: "Dashboard name" })).toHaveValue(
        "Renamed on close",
      );

      server.mount(contract.experiments.getExperimentDashboard, { status: 503 });
      const query = experimentDashboardQuery(
        editor.getStored().id,
        editor.experimentId,
        dashboardSession.user.id,
      );
      await act(() => editor.queryClient.refetchQueries({ queryKey: query.queryKey }));

      expect(await screen.findByRole("heading", { name: "errors.error" })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();
    } finally {
      closeSave.resolve();
    }
  });

  it("opens the editor after a successful detail read follows a failed close reload", async () => {
    const editor = setupDashboardReopen();
    const closeSave = Promise.withResolvers<void>();
    const patch = server.mount(contract.experiments.updateExperimentDashboard, {
      body: editor.persist,
      unblock: closeSave.promise,
    });
    const freshDetail = Promise.withResolvers<void>();

    try {
      await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
      const name = await screen.findByRole(
        "textbox",
        { name: "Dashboard name" },
        { timeout: 1500 },
      );
      fireEvent.change(name, { target: { value: "Renamed on close" } });
      editor.leave();
      await waitFor(() => expect(patch.callCount).toBe(1), { timeout: 1500 });
      editor.reopen();
      await screen.findByText("common.loading", {}, { timeout: 1500 });
      const failedDetail = server.mount(contract.experiments.getExperimentDashboard, {
        status: 503,
      });
      act(() => closeSave.resolve());
      await screen.findByRole("heading", { name: "errors.error" }, { timeout: 1500 });
      expect(failedDetail.called).toBe(true);
      expect(editor.getStored().name).toBe("Renamed on close");
      expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();

      act(() => onlineManager.setOnline(false));
      const detail = server.mount(contract.experiments.getExperimentDashboard, {
        body: { ...editor.getStored(), name: "Confirmed by detail" },
        unblock: freshDetail.promise,
      });
      act(() => onlineManager.setOnline(true));
      await waitFor(() => expect(detail.called).toBe(true), { timeout: 1500 });
      expect(screen.queryByRole("textbox", { name: "Dashboard name" })).toBeNull();

      act(() => freshDetail.resolve());
      expect(
        await screen.findByRole("textbox", { name: "Dashboard name" }, { timeout: 1500 }),
      ).toHaveValue("Confirmed by detail");
      await waitFor(() => expect(screen.getByTestId("probe-mode")).toHaveTextContent("edit"));
    } finally {
      onlineManager.setOnline(true);
      closeSave.resolve();
      freshDetail.resolve();
    }
  });
});
