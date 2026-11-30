import { createExperimentAccess, createExperimentDashboard } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import { notFound, useParams, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import DashboardLayout from "./layout";

const dashboardId = "dash-1";
const experimentId = "exp-1";

function renderLayout(children: ReactNode = <div data-testid="child">child</div>) {
  return render(<DashboardLayout>{children}</DashboardLayout>);
}

describe("DashboardLayout", () => {
  beforeEach(() => {
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        experiment: { id: experimentId, status: "active" },
        isAdmin: true,
      }),
    });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [] });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.watchExperimentTables, { status: 404 });
    vi.mocked(useParams).mockReturnValue({ id: experimentId, dashboardId });
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams() as ReturnType<typeof useSearchParams>,
    );
  });

  it("shows the loading state while the dashboard is in flight", () => {
    server.mount(contract.experiments.getExperimentDashboard, {
      body: createExperimentDashboard({ id: dashboardId }),
      delay: 999_999,
    });
    renderLayout();
    expect(screen.getByText("common.loading")).toBeInTheDocument();
    expect(screen.queryByTestId("child")).not.toBeInTheDocument();
  });

  it("calls notFound when the dashboard fetch returns 404", async () => {
    server.mount(contract.experiments.getExperimentDashboard, { status: 404 });
    renderLayout();
    await waitFor(() => {
      expect(vi.mocked(notFound)).toHaveBeenCalled();
    });
  });

  it("renders the form shell with the loaded dashboard and view mode by default", async () => {
    server.mount(contract.experiments.getExperimentDashboard, {
      body: createExperimentDashboard({ id: dashboardId, name: "Crop yield board" }),
    });
    renderLayout();
    expect(await screen.findByText("Crop yield board")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "ui.actions.edit" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ui.actions.back" })).toHaveAttribute(
      "href",
      `/en-US/platform/experiments/${experimentId}/dashboards`,
    );
    expect(screen.getByTestId("child")).toBeInTheDocument();
  });

  it("starts in edit mode when ?edit=1 is in the URL", async () => {
    server.mount(contract.experiments.getExperimentDashboard, {
      body: createExperimentDashboard({ id: dashboardId }),
    });
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams("edit=1") as ReturnType<typeof useSearchParams>,
    );
    renderLayout();
    expect(await screen.findByRole("button", { name: "ui.actions.done" })).toBeInTheDocument();
  });

  it("falls back to view mode when ?edit is any other value", async () => {
    server.mount(contract.experiments.getExperimentDashboard, {
      body: createExperimentDashboard({ id: dashboardId }),
    });
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams("edit=true") as ReturnType<typeof useSearchParams>,
    );
    renderLayout();
    expect(await screen.findByRole("button", { name: "ui.actions.edit" })).toBeInTheDocument();
  });

  it("renders an error display for non-404 errors", async () => {
    server.mount(contract.experiments.getExperimentDashboard, { status: 500 });
    renderLayout();
    await waitFor(() => {
      expect(screen.getByText("errors.error")).toBeInTheDocument();
    });
    expect(vi.mocked(notFound)).not.toHaveBeenCalled();
    expect(screen.queryByTestId("child")).not.toBeInTheDocument();
  });
});
