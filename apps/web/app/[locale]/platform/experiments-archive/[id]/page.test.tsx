import { createExperimentAccess } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { notFound } from "next/navigation";
import { use } from "react";
import { vi, describe, it, expect, beforeEach } from "vitest";

import { contract } from "@repo/api/contract";

import ExperimentOverviewPage from "./archived-experiment-overview-content";

vi.mock("@/components/error-display", () => ({
  ErrorDisplay: ({ error, title }: { error: Error; title: string }) => (
    <div data-testid="error-display">
      <div data-testid="error-title">{title}</div>
      <div data-testid="error-message">{error.message}</div>
    </div>
  ),
}));

vi.mock("~/components/experiment-overview/experiment-description", () => ({
  ExperimentDescription: () => <section aria-label="description" />,
}));
vi.mock("~/components/experiment-overview/experiment-details/experiment-details-card", () => ({
  ExperimentDetailsCard: () => <section aria-label="details" />,
}));
vi.mock("~/components/experiment-overview/experiment-data-inventory", () => ({
  ExperimentDataInventory: () => <section aria-label="data-inventory" />,
}));
vi.mock("~/components/experiment-overview/experiment-linked-workbook", () => ({
  ExperimentLinkedWorkbook: () => <section aria-label="workbook" />,
}));

const archivedAccess = createExperimentAccess({
  experiment: { id: "test-experiment-id", name: "Test", status: "archived" },
});

function mountDefaults(
  accessOverride?: Parameters<
    typeof server.mount<typeof contract.experiments.getExperimentAccess>
  >[1],
) {
  server.mount(
    contract.experiments.getExperimentAccess,
    accessOverride ?? { body: archivedAccess },
  );
  server.mount(contract.experiments.getExperimentLocations, { body: [] });
  server.mount(contract.experiments.listExperimentContributors, {
    body: { contributors: [], collaboratorCount: 0 },
  });
  server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });
}

const props = { params: Promise.resolve({ id: "test-experiment-id" }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(use).mockReturnValue({ id: "test-experiment-id" });
});

describe("<ExperimentOverviewPage />", () => {
  it("keeps the archive open while retrying a failed visualization list", async () => {
    const user = userEvent.setup();
    mountDefaults();
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { status: 500 });
    render(<ExperimentOverviewPage {...props} />);

    const retry = await screen.findByRole("button", { name: "errors.tryAgain" });
    expect(screen.getByLabelText("details")).toBeInTheDocument();
    expect(screen.queryByText("selector.noVisualizations")).not.toBeInTheDocument();

    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });
    await user.click(retry);
    expect(await screen.findByText("selector.noVisualizations")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows loading when experiment is loading", () => {
    mountDefaults({ body: archivedAccess, delay: 999_999 });
    render(<ExperimentOverviewPage {...props} />);

    expect(screen.getByText("loading")).toBeInTheDocument();
  });

  it("renders ErrorDisplay when there is an error loading", async () => {
    server.mount(contract.experiments.getExperimentAccess, { status: 500 });
    server.mount(contract.experiments.getExperimentLocations, { body: [] });
    server.mount(contract.experiments.listExperimentContributors, {
      body: { contributors: [], collaboratorCount: 0 },
    });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });

    render(<ExperimentOverviewPage {...props} />);

    await waitFor(() => {
      expect(screen.getByTestId("error-title")).toHaveTextContent("failedToLoad");
    });
  });

  it("shows notFound text when experiment data is missing", async () => {
    // Simulate a successful response whose `experiment` is null — defended
    // against by the page even though it's outside the typed schema shape.
    server.mount(contract.experiments.getExperimentAccess, {
      body: { experiment: null, hasAccess: false, isAdmin: false },
    });
    server.mount(contract.experiments.getExperimentLocations, { body: [] });
    server.mount(contract.experiments.listExperimentContributors, {
      body: { contributors: [], collaboratorCount: 0 },
    });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });

    render(<ExperimentOverviewPage {...props} />);

    await waitFor(() => {
      expect(screen.getByText("notFound")).toBeInTheDocument();
    });
  });

  it("shows notFound text when experiment is missing from body", async () => {
    // The actual response omits `experiment` entirely — same defensive path.
    server.mount(contract.experiments.getExperimentAccess, {
      body: { hasAccess: false, isAdmin: false },
    });
    server.mount(contract.experiments.getExperimentLocations, { body: [] });
    server.mount(contract.experiments.listExperimentContributors, {
      body: { contributors: [], collaboratorCount: 0 },
    });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });

    render(<ExperimentOverviewPage {...props} />);

    await waitFor(() => {
      expect(screen.getByText("notFound")).toBeInTheDocument();
    });
  });

  it("calls notFound when experiment is not archived", async () => {
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        experiment: { status: "active", name: "Test", id: "123" },
        hasAccess: true,
      }),
    });
    server.mount(contract.experiments.getExperimentLocations, { body: [] });
    server.mount(contract.experiments.listExperimentContributors, {
      body: { contributors: [], collaboratorCount: 0 },
    });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });

    render(<ExperimentOverviewPage {...props} />);

    await waitFor(() => {
      expect(vi.mocked(notFound)).toHaveBeenCalled();
    });
  });
});
