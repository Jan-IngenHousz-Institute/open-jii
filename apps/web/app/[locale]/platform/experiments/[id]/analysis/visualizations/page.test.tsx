import { createExperimentAccess, createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { notFound, useParams, useRouter } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import VisualizationsPage from "./visualizations-list-content";

vi.mock("~/components/experiment-visualizations/list/experiment-visualizations-list", () => ({
  default: ({
    experimentId,
    visualizations,
    isLoading,
    canDuplicate,
  }: {
    experimentId: string;
    visualizations: { id: string; name: string }[];
    isLoading: boolean;
    canDuplicate: boolean;
  }) => (
    <div
      data-testid="visualizations-list"
      data-loading={isLoading}
      data-can-duplicate={canDuplicate}
    >
      <div>Experiment: {experimentId}</div>
      {visualizations.map((viz) => (
        <div key={viz.id} data-testid={`viz-${viz.id}`}>
          {viz.name}
        </div>
      ))}
    </div>
  ),
}));

const accessPayload = createExperimentAccess({
  experiment: { id: "exp-123", status: "active" },
  isAdmin: true,
});

function mountDefaults(visualizations: ExperimentVisualization[] = []) {
  server.mount(contract.experiments.getExperimentAccess, { body: accessPayload });
  server.mount(contract.experiments.listExperimentVisualizationSummaries, {
    body: visualizations.map((chart) => ({ ...chart, preview: chart })),
  });
}

describe("VisualizationsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useParams).mockReturnValue({ id: "exp-123" });
  });

  describe("Successful loading state", () => {
    it("should render visualizations list", async () => {
      const mockVisualizations = [
        createVisualization({ id: "viz-1", name: "Temperature Over Time" }),
        createVisualization({ id: "viz-2", name: "Humidity Analysis" }),
      ];
      mountDefaults(mockVisualizations);

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByText("Experiment: exp-123")).toBeInTheDocument();
        expect(screen.getByTestId("viz-viz-1")).toBeInTheDocument();
      });
      // Each name appears twice now: once in its preview card above the table
      // and once in the table row, as on the dashboards page.
      expect(screen.getAllByText("Temperature Over Time")).toHaveLength(2);
      expect(screen.getByTestId("viz-viz-2")).toBeInTheDocument();
      expect(screen.getAllByText("Humidity Analysis")).toHaveLength(2);
    });

    it("should render create button", async () => {
      mountDefaults();

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByText("ui.actions.create")).toBeInTheDocument();
      });
    });

    it("should render create button with icon", async () => {
      mountDefaults();

      render(<VisualizationsPage />);

      await waitFor(() => {
        const button = screen.getByRole("button", { name: /ui.actions.create/ });
        expect(button.querySelector(".lucide-plus")).toBeInTheDocument();
      });
    });
  });

  describe("Navigation", () => {
    it("creates a draft visualization and navigates to its editor when Create is clicked", async () => {
      const user = userEvent.setup();
      mountDefaults();
      server.mount(contract.experiments.createExperimentVisualization, {
        body: createVisualization({ id: "new-viz-id" }),
      });

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /create/ })).not.toBeDisabled();
      });

      await user.click(screen.getByRole("button", { name: /create/ }));

      const mockRouter = vi.mocked(useRouter)();
      await waitFor(() => {
        expect(mockRouter.push).toHaveBeenCalledWith(
          expect.stringContaining("analysis/visualizations/new-viz-id"),
        );
      });
    });
  });

  describe("Empty state", () => {
    it("should render with no visualizations", async () => {
      mountDefaults([]);

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByTestId("visualizations-list")).toBeInTheDocument();
      });
      expect(screen.queryByTestId(/^viz-/)).not.toBeInTheDocument();
    });

    it("should still show create button when no visualizations exist", async () => {
      mountDefaults([]);

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByText("ui.actions.create")).toBeInTheDocument();
      });
    });
  });

  describe("Loading state", () => {
    it("should pass loading state to list component", () => {
      server.mount(contract.experiments.getExperimentAccess, { body: accessPayload });
      server.mount(contract.experiments.listExperimentVisualizationSummaries, {
        body: [],
        delay: 999_999,
      });

      render(<VisualizationsPage />);

      const list = screen.getByTestId("visualizations-list");
      expect(list.getAttribute("data-loading")).toBe("true");
    });
  });

  describe("Multiple visualizations", () => {
    it("should render many visualizations", async () => {
      const mockVisualizations = Array.from({ length: 10 }, (_, i) =>
        createVisualization({ id: `viz-${i}`, name: `Visualization ${i}` }),
      );
      mountDefaults(mockVisualizations);

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByTestId("viz-viz-0")).toBeInTheDocument();
      });

      // The three most recent are also previewed above the table, so their
      // names appear twice; the rest appear once.
      for (const viz of mockVisualizations) {
        expect(screen.getByTestId(`viz-${viz.id}`)).toBeInTheDocument();
        expect(screen.getAllByText(viz.name).length).toBeGreaterThanOrEqual(1);
      }
      expect(screen.getAllByRole("link", { name: /Visualization/ })).toHaveLength(3);
    });
  });

  describe("Component integration", () => {
    it.each([
      { status: "active", isAdmin: true },
      { status: "active", isAdmin: false },
      { status: "stale", isAdmin: true },
      { status: "published", isAdmin: true },
    ] as const)(
      "matches Duplicate eligibility for $status with admin=$isAdmin",
      async ({ status, isAdmin }) => {
        mountDefaults();
        server.mount(contract.experiments.getExperimentAccess, {
          body: createExperimentAccess({ experiment: { id: "exp-123", status }, isAdmin }),
        });

        render(<VisualizationsPage />);

        await waitFor(() => {
          expect(screen.getByTestId("visualizations-list")).toHaveAttribute(
            "data-can-duplicate",
            String(isAdmin),
          );
        });
      },
    );

    it("should pass correct experiment ID to list component", async () => {
      mountDefaults();

      render(<VisualizationsPage />);

      await waitFor(() => {
        expect(screen.getByText("Experiment: exp-123")).toBeInTheDocument();
      });
    });
  });

  describe("Archived experiment handling", () => {
    it("calls notFound and disables Duplicate for an admin of an archived experiment", async () => {
      server.mount(contract.experiments.getExperimentAccess, {
        body: createExperimentAccess({
          experiment: { status: "archived" },
          isAdmin: true,
        }),
      });
      server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });

      render(<VisualizationsPage />);

      await waitFor(() => expect(notFound).toHaveBeenCalled());
      expect(screen.getByTestId("visualizations-list")).toHaveAttribute(
        "data-can-duplicate",
        "false",
      );
    });
  });
});
