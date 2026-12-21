import {
  createExperimentAccess,
  createExperimentDashboard,
  createExperimentDashboardSummary,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { notFound, useParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import ExperimentDashboardsPage from "./dashboards-list-content";

const experimentId = "exp-123";

function mountAccess(isAdmin = true, status: "active" | "archived" = "active") {
  return server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({
      isAdmin,
      experiment: { id: experimentId, status },
    }),
  });
}

describe("ExperimentDashboardsPage", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ id: experimentId });
  });

  it("renders the page title and subtitle", () => {
    mountAccess();
    server.mount(contract.experiments.listExperimentDashboardSummaries, { body: [] });

    render(<ExperimentDashboardsPage />);

    expect(screen.getByText("ui.title")).toBeInTheDocument();
    expect(screen.getByText("ui.subtitle")).toBeInTheDocument();
  });

  it("lists dashboards returned by the API", async () => {
    const a = createExperimentDashboard({ experimentId, name: "Heatmap board" });
    const b = createExperimentDashboard({ experimentId, name: "Wellness board" });
    mountAccess();
    server.mount(contract.experiments.listExperimentDashboardSummaries, {
      body: [a, b].map((preview) => createExperimentDashboardSummary({ preview })),
    });

    render(<ExperimentDashboardsPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Heatmap board").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("Wellness board").length).toBeGreaterThan(0);
  });

  it("shows a recent edit on a later API page in both the table and highlights", async () => {
    mountAccess();
    const first = Array.from({ length: 1000 }, (_, i) =>
      createExperimentDashboardSummary({
        name: "Earlier " + i,
        updatedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const latest = createExperimentDashboard({
      experimentId,
      name: "Last page edit",
      updatedAt: "2026-02-01T00:00:00Z",
    });
    const list = server.mount(contract.experiments.listExperimentDashboardSummaries, {
      body: ({ query }: SpyCall) =>
        !query.afterId ? first : [createExperimentDashboardSummary({ preview: latest })],
    });
    render(<ExperimentDashboardsPage />);
    await waitFor(() => expect(screen.getAllByText("Last page edit")).toHaveLength(2));
    expect(list.calls.map((call) => call.query.afterId)).toEqual([undefined, first[999].id]);
    expect(document.querySelectorAll("tbody tr")).toHaveLength(20);
  });

  it("disables the create button while access is loading", () => {
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({ isAdmin: true }),
      delay: 999_999,
    });
    server.mount(contract.experiments.listExperimentDashboardSummaries, { body: [] });

    render(<ExperimentDashboardsPage />);

    const createButton = screen.getByRole("button", { name: "ui.actions.create" });
    expect(createButton).toBeDisabled();
    expect(createButton.querySelector(".lucide-plus")).toBeInTheDocument();
  });

  it("disables the create button when the caller is not an admin", async () => {
    mountAccess(false);
    server.mount(contract.experiments.listExperimentDashboardSummaries, { body: [] });

    render(<ExperimentDashboardsPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "ui.actions.create" })).toBeDisabled();
    });
  });

  it("creates a dashboard and navigates to its edit view on click", async () => {
    const user = userEvent.setup();
    mountAccess();
    server.mount(contract.experiments.listExperimentDashboardSummaries, { body: [] });
    const created = createExperimentDashboard({ id: "new-board", experimentId });
    const createSpy = server.mount(contract.experiments.createExperimentDashboard, {
      status: 201,
      body: created,
    });

    const { router } = render(<ExperimentDashboardsPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "ui.actions.create" })).not.toBeDisabled();
    });
    await user.click(screen.getByRole("button", { name: "ui.actions.create" }));

    await waitFor(() => {
      expect(JSON.stringify(createSpy.body)).toMatch(/"name":"form\.namePlaceholder/);
    });
    expect(router.push).toHaveBeenCalledWith(
      `/en-US/platform/experiments/${experimentId}/dashboards/new-board?edit=1`,
    );
  });

  it("calls notFound when the underlying experiment is archived", async () => {
    mountAccess(true, "archived");
    server.mount(contract.experiments.listExperimentDashboardSummaries, { body: [] });

    render(<ExperimentDashboardsPage />);

    await waitFor(() => {
      expect(vi.mocked(notFound)).toHaveBeenCalled();
    });
  });
});
