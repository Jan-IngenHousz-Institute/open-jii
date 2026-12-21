import {
  createExperimentAccess,
  createExperimentDashboardSummary,
  createVisualizationSummary,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { ReadonlyURLSearchParams, useParams, usePathname, useSearchParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { STALE_LIST_CURSOR } from "@repo/api/shared/errors";

import ArchiveCharts from "./experiments-archive/[id]/analysis/visualizations/archived-visualizations-list-content";
import Charts from "./experiments/[id]/analysis/visualizations/visualizations-list-content";
import Dashboards from "./experiments/[id]/dashboards/dashboards-list-content";

const experimentId = "exp-1";
const charts = {
  endpoint: "visualization-summaries",
  empty: "ui.messages.noVisualizations",
  create: createVisualizationSummary,
};

describe.each([
  {
    Page: Dashboards,
    path: "experiments/exp-1/dashboards",
    endpoint: "dashboard-summaries",
    empty: "ui.messages.emptyDashboard",
    create: createExperimentDashboardSummary,
  },
  { Page: Charts, path: "experiments/exp-1/analysis/visualizations", ...charts },
  { Page: ArchiveCharts, path: "experiments-archive/exp-1/analysis/visualizations", ...charts },
])("$path", ({ Page, path, endpoint, empty, create }) => {
  const url = `${API_URL}/api/v1/experiments/${experimentId}/${endpoint}`;

  beforeEach(() => {
    const pathname = "/platform/" + path;
    window.history.replaceState(null, "", pathname + "?page=2");
    vi.mocked(useParams).mockReturnValue({ id: experimentId });
    vi.mocked(usePathname).mockReturnValue(pathname);
    vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams("page=2"));
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({ experiment: { id: experimentId, status: "active" } }),
    });
  });

  it("keeps page two after two stale cursors and retries the complete list", async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 1000 }, (_, i) => create({ name: "Row " + (i + 1) }));
    const cursors: (string | null)[] = [];
    const retryPage = Promise.withResolvers<void>();
    server.use(
      http.get(url, async ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("afterId");
        cursors.push(cursor);
        if (cursors.length > 4) {
          await retryPage.promise;
          return HttpResponse.json(rows.slice(0, 21));
        }
        if (!cursor) return HttpResponse.json(rows);
        return HttpResponse.json(
          {
            defined: true,
            code: "CONFLICT",
            message: "Restart the list",
            data: { code: STALE_LIST_CURSOR },
          },
          { status: 409 },
        );
      }),
    );

    render(<Page />);
    const retry = await screen.findByRole("button", { name: "errors.tryAgain" });
    expect(cursors).toEqual([null, rows[999].id, null, rows[999].id]);
    expect(screen.getByRole("alert")).toHaveTextContent("errors.listLoadFailed");
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    expect(screen.queryByText("ui.labels.listCount")).not.toBeInTheDocument();
    expect(window.location.search).toBe("?page=2");

    await user.click(retry);
    await waitFor(() => expect(cursors.at(4)).toBeNull());
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    expect(window.location.search).toBe("?page=2");
    retryPage.resolve();
    expect(await screen.findByText("Row 21")).toBeInTheDocument();
    expect(screen.queryByText("Row 1")).not.toBeInTheDocument();
    expect(cursors).toHaveLength(5);
    expect(window.location.search).toBe("?page=2");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a real empty result and then clamps the page", async () => {
    server.use(http.get(url, () => HttpResponse.json([])));
    render(<Page />);
    expect(await screen.findByText(empty)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "errors.tryAgain" })).not.toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe(""));
  });
});
