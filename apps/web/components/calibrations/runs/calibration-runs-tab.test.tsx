import { LineChart } from "@/components/charts/line-chart";
import {
  createCalibrationDefinitionRun,
  createCalibrationDefinitionRunChart,
  createCalibrationDefinitionRunPage,
  createCalibrationDefinitionRunPoint,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { CalibrationDefinitionRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationRunsTab } from "./calibration-runs-tab";

vi.mock("@/components/charts/line-chart", () => ({
  LineChart: vi.fn(() => <div data-testid="line-chart" />),
}));

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const NEXT_PAGE = { name: "pagination.next" };

function renderPage() {
  render(
    <CalibrationRunsTab definitionId={DEFINITION_ID} calibrationName="MiniPAR PAR calibration" />,
  );
}

/** Answers both reads as the server does: test runs only when asked for, `perPage` runs a page. */
function mountRuns(runs: CalibrationDefinitionRun[], perPage = 20) {
  const testRunCount = runs.filter((run) => run.definitionVersionId === null).length;
  const listed = ({ query }: SpyCall) =>
    runs.filter((run) => query.testRuns === "true" || run.definitionVersionId !== null);

  const list = server.mount(contract.iot.listCalibrationDefinitionRuns, {
    body: (call: SpyCall) => {
      const page = Number(call.query.page);
      const matching = listed(call);
      return createCalibrationDefinitionRunPage(
        matching.slice((page - 1) * perPage, page * perPage),
        {
          page,
          totalPages: Math.ceil(matching.length / perPage),
          totalCount: matching.length,
          testRunCount,
        },
      );
    },
  });
  const chart = server.mount(contract.iot.getCalibrationDefinitionRunChart, {
    body: (call: SpyCall) =>
      createCalibrationDefinitionRunChart(
        listed(call).map((run) => createCalibrationDefinitionRunPoint(run)),
      ),
  });

  return { list, chart };
}

function renderTab(runs: CalibrationDefinitionRun[], perPage?: number) {
  const spies = mountRuns(runs, perPage);
  renderPage();
  return spies;
}

// jsdom's Blob has no text().
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.readAsText(blob);
  });
}

/** The series the chart was last drawn with, by device and value. */
function plottedSeries() {
  const props = vi.mocked(LineChart).mock.lastCall?.[0];
  return (props?.data ?? []).map((line) => ({ name: line.name, y: line.y }));
}

const RELEASED = createCalibrationDefinitionRun({
  deviceId: "d1",
  deviceName: "MiniPAR 01",
  createdAt: "2026-10-02T10:00:00.000Z",
  instruments: [
    {
      role: "lamp",
      connected: true,
      model: "kiprim-dc",
      identityLine: "KIPRIM DC310S",
      acceptedByOperator: false,
    },
    {
      role: "par_ref",
      connected: true,
      model: "minipar-reference",
      identityLine: "hello | Par_REF",
      acceptedByOperator: false,
    },
  ],
});

const TEST_RUN = createCalibrationDefinitionRun({
  deviceId: "d2",
  deviceName: "MiniPAR 02",
  createdAt: "2026-10-01T10:00:00.000Z",
  definitionVersion: null,
  definitionVersionId: null,
  status: "computed",
  writtenToDeviceAt: null,
  blocks: { par: { status: "computed", coefficients: { slope: 1.4, intercept: 0.2 }, r2: null } },
});

describe("CalibrationRunsTab", () => {
  beforeEach(() => {
    vi.mocked(LineChart).mockClear();
  });

  it("lists each run with its columns and the reference instruments", async () => {
    renderTab([RELEASED]);

    const table = await screen.findByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "iot.calibration.runsTab.columns.device",
      "iot.calibration.runsTab.columns.date",
      "iot.calibration.runsTab.columns.version",
      "iot.calibration.runsTab.columns.outcome",
      "iot.calibration.runsTab.columns.operator",
      "iot.calibration.runsTab.columns.reference",
      "slope",
      "intercept",
      "iot.calibration.runsTab.columns.r2",
      "iot.calibration.runsTab.columns.written",
    ]);

    const row = within(table).getAllByRole("row")[1];
    expect(within(row).getByText("MiniPAR 01")).toBeInTheDocument();
    expect(within(row).getByText("iot.calibration.runs.definition:1")).toBeInTheDocument();
    expect(within(row).getByText("iot.calibration.status.approved")).toBeInTheDocument();
    expect(within(row).getByText("Ada Bench")).toBeInTheDocument();
    expect(
      within(row).getByText("iot.calibration.runsTab.referenceInstrument"),
    ).toBeInTheDocument();
    expect(within(row).getByText("0.9998")).toBeInTheDocument();
    expect(within(row).getByText("iot.calibration.runsTab.verified")).toBeInTheDocument();
  });

  it("hides test runs until the researcher shows them, and marks them", async () => {
    renderTab([RELEASED, TEST_RUN]);

    await screen.findByRole("table");
    expect(screen.queryByText("MiniPAR 02")).toBeNull();
    expect(plottedSeries().map((line) => line.name)).toEqual(["MiniPAR 01"]);

    await userEvent.click(screen.getByRole("switch"));

    const row = await screen.findByRole("row", { name: /MiniPAR 02/ });
    expect(within(row).getByText("iot.calibration.runs.testRun")).toBeInTheDocument();
    expect(within(row).getAllByText("–")).toHaveLength(2);
    await waitFor(() => {
      expect(plottedSeries().map((line) => line.name)).toEqual(["MiniPAR 01", "MiniPAR 02"]);
    });
  });

  it("says so when every run is a test run", async () => {
    renderTab([TEST_RUN]);

    expect(await screen.findByText("iot.calibration.runsTab.onlyTestRuns")).toBeInTheDocument();
  });

  it("plots the chosen coefficient of the chosen block, and the table follows the block", async () => {
    const twoBlocks = createCalibrationDefinitionRun({
      deviceName: "MiniPAR 01",
      blocks: {
        par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 }, r2: 0.9998 },
        dark: { status: "computed", coefficients: { offset: 3.5 }, r2: 0.91 },
      },
    });
    renderTab([twoBlocks]);

    await screen.findByRole("table");
    expect(plottedSeries()).toEqual([{ name: "MiniPAR 01", y: [3.5] }]);
    expect(screen.getByRole("columnheader", { name: "offset" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("combobox", { name: "iot.calibration.runsTab.block" }));
    await userEvent.click(screen.getByRole("option", { name: "par" }));

    expect(plottedSeries()).toEqual([{ name: "MiniPAR 01", y: [0.96] }]);
    expect(screen.getByRole("columnheader", { name: "slope" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "offset" })).toBeNull();

    await userEvent.click(
      screen.getByRole("combobox", { name: "iot.calibration.runsTab.coefficient" }),
    );
    await userEvent.click(screen.getByRole("option", { name: "intercept" }));

    expect(plottedSeries()).toEqual([{ name: "MiniPAR 01", y: [-1.08] }]);
  });

  it("shows no Block select for a calibration with one block", async () => {
    renderTab([RELEASED]);

    await screen.findByRole("table");
    expect(screen.queryByRole("combobox", { name: "iot.calibration.runsTab.block" })).toBeNull();
    expect(
      screen.getByRole("combobox", { name: "iot.calibration.runsTab.coefficient" }),
    ).toBeInTheDocument();
  });

  describe("a calibration with more runs than one page", () => {
    const RUNS = [1, 2, 3].map((day) =>
      createCalibrationDefinitionRun({
        deviceId: `d${day}`,
        deviceName: `MiniPAR 0${day}`,
        createdAt: `2026-09-0${4 - day}T10:00:00.000Z`,
      }),
    );

    it("turns the pages of the table and leaves the chart as it is", async () => {
      const { chart } = renderTab(RUNS, 2);

      expect(await screen.findByRole("link", { name: "MiniPAR 01" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "MiniPAR 02" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "MiniPAR 03" })).toBeNull();
      expect(plottedSeries()).toHaveLength(3);
      const drawn = vi.mocked(LineChart).mock.calls.length;

      await userEvent.click(screen.getByRole("button", NEXT_PAGE));

      expect(await screen.findByRole("link", { name: "MiniPAR 03" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "MiniPAR 01" })).toBeNull();
      expect(screen.getByRole("button", NEXT_PAGE)).toBeDisabled();
      expect(chart.callCount).toBe(1);
      expect(vi.mocked(LineChart).mock.calls).toHaveLength(drawn);
    });

    it("goes back to the first page when test runs are shown", async () => {
      const { list } = renderTab([...RUNS, TEST_RUN], 2);
      await userEvent.click(await screen.findByRole("button", NEXT_PAGE));
      await screen.findByRole("link", { name: "MiniPAR 03" });

      await userEvent.click(screen.getByRole("switch"));

      expect(await screen.findByRole("link", { name: "MiniPAR 01" })).toBeInTheDocument();
      expect(list.calls.at(-1)?.query).toEqual({ page: "1", testRuns: "true" });
    });

    it("offers a page that could not be loaded again", async () => {
      renderTab(RUNS, 2);
      await screen.findByRole("table");
      server.mount(contract.iot.listCalibrationDefinitionRuns, { status: 500 });
      await userEvent.click(screen.getByRole("button", NEXT_PAGE));
      expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();

      mountRuns(RUNS, 2);
      await userEvent.click(screen.getByRole("button", { name: "errors.tryAgain" }));

      expect(await screen.findByRole("link", { name: "MiniPAR 03" })).toBeInTheDocument();
    });
  });

  describe("the chart", () => {
    const devices = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        createCalibrationDefinitionRun({ deviceName: `MiniPAR ${index}` }),
      );

    it.each([
      { count: 10, hasLegend: true },
      { count: 11, hasLegend: false },
    ])(
      "draws $count devices with a legend: $hasLegend, each point naming its device",
      async ({ count, hasLegend }) => {
        renderTab(devices(count));
        await screen.findByRole("table");

        const props = vi.mocked(LineChart).mock.lastCall?.[0];

        expect(props?.data).toHaveLength(count);
        expect(props?.config?.showLegend).toBe(hasLegend);
        expect(props?.data[0].hovertemplate).toContain("%{fullData.name}");
      },
    );

    it("says how many runs it draws when there are more", async () => {
      mountRuns([RELEASED]);
      server.mount(contract.iot.getCalibrationDefinitionRunChart, {
        body: createCalibrationDefinitionRunChart([createCalibrationDefinitionRunPoint(RELEASED)], {
          totalCount: 4020,
        }),
      });
      renderPage();

      expect(
        await screen.findByText("iot.calibration.runsTab.chartNewest:1:4,020"),
      ).toBeInTheDocument();
    });

    it("says nothing of older runs when it draws them all", async () => {
      renderTab([RELEASED]);

      await screen.findByRole("table");
      expect(screen.queryByText(/chartNewest/)).toBeNull();
    });

    it("keeps the table when its points could not be loaded, and offers them again", async () => {
      mountRuns([RELEASED]);
      server.mount(contract.iot.getCalibrationDefinitionRunChart, { status: 500 });
      renderPage();

      expect(await screen.findByText("iot.calibration.runsTab.chartError")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "MiniPAR 01" })).toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "slope" })).toBeInTheDocument();

      mountRuns([RELEASED]);
      await userEvent.click(screen.getByRole("button", { name: "errors.tryAgain" }));

      expect(await screen.findByTestId("line-chart")).toBeInTheDocument();
    });
  });

  describe("the export", () => {
    const EXPORT = { name: "iot.calibration.runsTab.export" };
    const downloads: string[] = [];
    const blobs: Blob[] = [];

    beforeEach(() => {
      downloads.length = 0;
      blobs.length = 0;
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        downloads.push(this.download);
      });
      vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
        if (blob instanceof Blob) {
          blobs.push(blob);
        }
        return "blob:runs";
      });
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function exportedLines(): Promise<string[]> {
      await waitFor(() => {
        expect(blobs).toHaveLength(1);
      });
      return (await readText(blobs[0])).trim().split(/\r?\n/);
    }

    it("writes the runs listed to a CSV file named after the calibration and the day", async () => {
      renderTab([RELEASED, TEST_RUN]);

      await userEvent.click(await screen.findByRole("button", EXPORT));

      const lines = await exportedLines();
      expect(downloads).toEqual([
        expect.stringMatching(/^minipar-par-calibration-\d{4}-\d{2}-\d{2}\.csv$/),
      ]);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("iot.calibration.runsTab.columns.reference");
      expect(lines[1]).toContain("MiniPAR 01");
      expect(lines[1]).toContain("2026-10-02T10:00:00.000Z");
      expect(lines[1]).toContain("0.9998");
    });

    it("writes the runs of every page, and one that moved between two pages once", async () => {
      const [first, moved, last] = [1, 2, 3].map((day) =>
        createCalibrationDefinitionRun({ deviceName: `MiniPAR 0${day}` }),
      );
      mountRuns([first, moved, last]);
      renderPage();
      const button = await screen.findByRole("button", EXPORT);
      const list = server.mount(contract.iot.listCalibrationDefinitionRuns, {
        body: ({ query }: SpyCall) =>
          createCalibrationDefinitionRunPage(query.page === "1" ? [first, moved] : [moved, last], {
            totalPages: 2,
          }),
      });

      await userEvent.click(button);

      const lines = await exportedLines();
      expect(list.calls.map(({ query }) => query)).toEqual([
        { page: "1", pageSize: "100" },
        { page: "2", pageSize: "100" },
      ]);
      expect(lines.slice(1).map((line) => line.split(",")[0])).toEqual([
        "MiniPAR 01",
        "MiniPAR 02",
        "MiniPAR 03",
      ]);
    });

    describe("with runs whose blocks differ from page to page", () => {
      const PAR_RUN = createCalibrationDefinitionRun({ deviceName: "MiniPAR 01" });
      const DARK_RUN = createCalibrationDefinitionRun({
        deviceName: "MiniPAR 02",
        createdAt: "2026-08-01T10:00:00.000Z",
        blocks: { dark: { status: "computed", coefficients: { offset: 3.5 }, r2: 0.91 } },
      });

      async function expectParExported() {
        expect(screen.getByRole("columnheader", { name: "slope" })).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", EXPORT));

        const [header, ...rows] = (await exportedLines()).map((line) => line.split(","));
        expect(header).toEqual(expect.arrayContaining(["slope", "intercept"]));
        expect(header).not.toContain("offset");
        expect(rows.map(([device]) => device)).toEqual(["MiniPAR 01", "MiniPAR 02"]);
      }

      it("writes the block on screen, not one chosen on a page that listed it", async () => {
        mountRuns([PAR_RUN, DARK_RUN], 1);
        server.mount(contract.iot.getCalibrationDefinitionRunChart, {
          body: createCalibrationDefinitionRunChart([createCalibrationDefinitionRunPoint(PAR_RUN)]),
        });
        renderPage();
        await userEvent.click(await screen.findByRole("button", NEXT_PAGE));
        await screen.findByRole("link", { name: "MiniPAR 02" });
        await userEvent.click(
          screen.getByRole("combobox", { name: "iot.calibration.runsTab.block" }),
        );
        await userEvent.click(screen.getByRole("option", { name: "dark" }));
        expect(screen.getByRole("columnheader", { name: "offset" })).toBeInTheDocument();

        await userEvent.click(screen.getByRole("button", { name: "pagination.previous" }));
        await screen.findByRole("link", { name: "MiniPAR 01" });

        await expectParExported();
      });

      it("writes the block the tab opened on when the chart could not be read", async () => {
        mountRuns([PAR_RUN, DARK_RUN], 1);
        server.mount(contract.iot.getCalibrationDefinitionRunChart, { status: 500 });
        renderPage();
        await screen.findByRole("table");

        await expectParExported();
      });
    });

    it("writes no file and says so when a page could not be read", async () => {
      renderTab([RELEASED]);
      const button = await screen.findByRole("button", EXPORT);
      server.mount(contract.iot.listCalibrationDefinitionRuns, { status: 500 });

      await userEvent.click(button);

      await waitFor(() => {
        expect(vi.mocked(toast)).toHaveBeenCalledWith(
          expect.objectContaining({ description: "iot.calibration.runsTab.exportFailed" }),
        );
      });
      expect(blobs).toHaveLength(0);
      expect(button).toBeEnabled();
    });
  });

  it("opens a run's Session record on its device's Calibration tab", async () => {
    renderTab([RELEASED]);

    const link = await screen.findByRole("link", { name: "MiniPAR 01" });
    const href = `/en-US/platform/devices/d1/calibration?run=${RELEASED.id}`;
    expect(link).toHaveAttribute("href", href);

    await userEvent.click(screen.getByText("Ada Bench"));

    await waitFor(() => {
      expect(useRouter().push).toHaveBeenCalledWith(href);
    });
  });

  it("says so when none of the reader's devices holds a run of this calibration", async () => {
    renderTab([]);

    expect(await screen.findByText("iot.calibration.runsTab.empty")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
