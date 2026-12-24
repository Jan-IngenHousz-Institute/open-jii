import { LineChart } from "@/components/charts/line-chart";
import { createCalibrationDefinitionRun } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { CalibrationDefinitionRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationRunsTab } from "./calibration-runs-tab";

vi.mock("@/components/charts/line-chart", () => ({
  LineChart: vi.fn(() => <div data-testid="line-chart" />),
}));

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

function renderTab(runs: CalibrationDefinitionRun[]) {
  server.mount(contract.iot.listCalibrationDefinitionRuns, { body: runs });
  render(
    <CalibrationRunsTab definitionId={DEFINITION_ID} calibrationName="MiniPAR PAR calibration" />,
  );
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

  afterEach(() => {
    vi.unstubAllGlobals();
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

    const row = screen.getByRole("row", { name: /MiniPAR 02/ });
    expect(within(row).getByText("iot.calibration.runs.testRun")).toBeInTheDocument();
    expect(within(row).getAllByText("–")).toHaveLength(2);
    expect(plottedSeries().map((line) => line.name)).toEqual(["MiniPAR 01", "MiniPAR 02"]);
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

  it("exports the rows on screen as a CSV file named after the calibration and the day", async () => {
    const downloads: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    const blobs: Blob[] = [];
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = vi.fn((blob: Blob) => {
          blobs.push(blob);
          return "blob:runs";
        });
        static revokeObjectURL = vi.fn();
      },
    );

    try {
      renderTab([RELEASED, TEST_RUN]);

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.runsTab.export" }),
      );

      expect(downloads).toEqual([
        expect.stringMatching(/^minipar-par-calibration-\d{4}-\d{2}-\d{2}\.csv$/),
      ]);
      const lines = (await readText(blobs[0])).trim().split(/\r?\n/);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("iot.calibration.runsTab.columns.reference");
      expect(lines[1]).toContain("MiniPAR 01");
      expect(lines[1]).toContain("2026-10-02T10:00:00.000Z");
      expect(lines[1]).toContain("0.9998");
    } finally {
      click.mockRestore();
    }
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
