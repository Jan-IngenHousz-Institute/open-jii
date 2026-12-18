import {
  createAmbitTrace,
  createCommandCell,
  createOutputCell,
  createProtocolCell,
  createRunTiming,
} from "@/test/factories";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { formatJson } from "~/lib/json-format";

import { BlockActions, BlockLayout, WorkbookRunContext } from "../block-layout";
import { OutputCellComponent } from "./output-cell";

const useProtocolMock = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/protocol/useProtocol/useProtocol", () => ({
  useProtocol: useProtocolMock,
}));

// Plotly cannot run in jsdom; render stubs that expose the series for assertions.
// Mock factories are hoisted so we use React.createElement (no JSX) to avoid runtime ordering issues.
vi.mock("@/components/charts/line-chart", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  const { createElement } = await import("react");
  return {
    ...actual,
    LineChart: ({ data }: { data: { name: string; y: number[] }[] }) =>
      createElement(
        "div",
        {
          "data-testid": "line-chart",
          "data-series": JSON.stringify(data.map((s) => s.name)),
        },
        data.map((s) =>
          createElement("div", { key: s.name, "data-testid": `series-${s.name}` }, s.y.join(",")),
        ),
      ),
  };
});

interface MockPlotlyTrace {
  name?: string;
  y?: number[];
  x?: number[];
  marker?: { color?: string; symbol?: string };
}

vi.mock("@/components/charts/plotly-chart", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  const { createElement } = await import("react");
  return {
    ...actual,
    PlotlyChart: ({ data, layout }: { data: MockPlotlyTrace[]; layout?: unknown }) =>
      createElement(
        "div",
        {
          "data-testid": "plotly-chart",
          "data-series": JSON.stringify(data.map((s) => s.name ?? "")),
          "data-traces": JSON.stringify(data),
          "data-layout": JSON.stringify(layout),
        },
        data.map((s) =>
          createElement(
            "div",
            { key: s.name ?? "", "data-testid": `series-${s.name ?? ""}` },
            (s.y ?? []).join(","),
          ),
        ),
      ),
  };
});

// jsdom does not implement navigator.clipboard, so provide a minimal stub so
// useCopyToClipboard resolves instead of throwing. Hoisted so tests can
// assert payloads and reset between runs (otherwise call counts leak).
const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(navigator, "clipboard", {
  value: { writeText },
  writable: true,
  configurable: true,
});

describe("OutputCellComponent", () => {
  const onUpdate = vi.fn();
  const onDelete = vi.fn();

  beforeEach(() => {
    writeText.mockClear();
    onUpdate.mockClear();
    onDelete.mockClear();
    useProtocolMock.mockReset();
    useProtocolMock.mockReturnValue({ data: undefined, isLoading: false });
  });

  it("displays execution time and messages with correct severity styling", () => {
    const cell = createOutputCell({
      executionTime: 2500,
      messages: ["Error: sensor failed", "Warning: low battery", "Measurement started"],
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("2.50s")).toBeInTheDocument();
    expect(screen.getByText("Error: sensor failed")).toBeInTheDocument();
    expect(screen.getByText("Warning: low battery")).toBeInTheDocument();
    expect(screen.getByText("Measurement started")).toBeInTheDocument();
  });

  describe("recorded MultispeQ schedule", () => {
    function scheduledOutput(firmware: string, readings = [10, 20, 30]) {
      const data = { set: [{ data_raw: readings }] };
      return createOutputCell({
        data,
        deviceResults: [{ deviceId: "d", deviceLabel: "Probe", hardware: "2", firmware, data }],
        timing: createRunTiming(),
      });
    }
    const tab = (name: string) => screen.getByRole("tab", { name: "output.tab" + name });

    it("opens the plot in paired view and restores the inline selection on exit", async () => {
      const user = userEvent.setup();
      render(
        <BlockLayout
          id="sample"
          outputOnly={false}
          source={<BlockActions />}
          output={
            <OutputCellComponent
              cell={scheduledOutput("3.211")}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          }
        />,
      );
      const open = screen.getByRole("button", { name: "layout.showOutput" });
      expect(tab("Table")).toHaveAttribute("aria-selected", "true");
      await user.click(open);
      expect(tab("Timeseries")).toHaveAttribute("aria-selected", "true");
      const plot = screen.getByTestId("plotly-chart");
      await user.keyboard("{Escape}");
      expect(tab("Table")).toHaveAttribute("aria-selected", "true");
      expect(screen.getByTestId("plotly-chart")).toBe(plot);
      await user.click(tab("Json"));
      const outputButton = screen.getAllByRole("button", { name: "layout.fullscreen" })[1];
      await user.click(outputButton);
      expect(tab("Json")).toHaveAttribute("aria-selected", "true");
      await user.keyboard("{Escape}");
      await user.click(open);
      expect(tab("Timeseries")).toHaveAttribute("aria-selected", "true");
      await user.click(tab("Timing"));
      await user.keyboard("{Escape}");
      expect(tab("Json")).toHaveAttribute("aria-selected", "true");
      expect(screen.getByTestId("plotly-chart")).toBe(plot);
      // The tab picked inside View output does not carry over to the next opening.
      await user.click(open);
      expect(tab("Timeseries")).toHaveAttribute("aria-selected", "true");
    });

    it("shows one Stop beside the exit while a run is going in View output", async () => {
      const user = userEvent.setup();
      const stop = vi.fn();
      render(
        <WorkbookRunContext.Provider value={{ stop }}>
          <BlockLayout
            id="sample"
            outputOnly={false}
            source={<BlockActions />}
            output={
              <OutputCellComponent
                cell={scheduledOutput("3.211")}
                onUpdate={onUpdate}
                onDelete={onDelete}
              />
            }
          />
        </WorkbookRunContext.Provider>,
      );
      expect(screen.queryByRole("button", { name: "iot.workbookBar.stop" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "layout.showOutput" }));
      await user.click(screen.getByRole("button", { name: "iot.workbookBar.stop" }));
      expect(stop).toHaveBeenCalledOnce();
    });

    it("opens the raw timing plot from the default table", async () => {
      render(
        <OutputCellComponent
          cell={scheduledOutput("3.211")}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await userEvent.setup().click(tab("Timing"));
      expect(screen.getByTestId("series-data_raw")).toHaveTextContent("10,20,30");
    });

    it("normalizes each detector independently when two share an LED", async () => {
      const cell = scheduledOutput("3.211", [10, 200, 30, 100]);
      if (!cell.timing) throw new Error("Missing timing");
      cell.timing.code = [
        {
          pulses: [2],
          pulse_distance: [1000],
          pulsed_lights: [[3, 3]],
          detectors: [[1, 2]],
          pulse_length: [[30, 30]],
          pulsed_lights_brightness: [[80, 80]],
        },
      ];
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
      await userEvent.setup().click(tab("Timeseries"));
      const traces = JSON.parse(
        screen.getByTestId("plotly-chart").dataset.traces ?? "[]",
      ) as MockPlotlyTrace[];
      expect(traces).toMatchObject([
        { name: "590 nm (amber, body) · D1 [10-30]", y: [0, 1] },
        { name: "590 nm (amber, body) · D2 [100-200]", y: [1, 0] },
      ]);
      // Same LED, same hue: the detectors interleave, so only the marker tells them apart.
      const [d1, d2] = traces.map((trace) => trace.marker);
      expect(d1?.color).toBe(d2?.color);
      expect(d1?.symbol).not.toBe(d2?.symbol);
    });

    it("uses scheduled slots with the original normalized Plotly traces, keeping the plot mounted across tabs", async () => {
      const user = userEvent.setup();
      render(
        <OutputCellComponent
          cell={scheduledOutput("3.211")}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await user.click(tab("Timeseries"));
      const plot = screen.getByTestId("plotly-chart");
      const traces = JSON.parse(plot.getAttribute("data-traces") ?? "[]") as MockPlotlyTrace[];
      expect(traces[0]).toMatchObject({ x: [0.0005, 0.0015, 0.0025], y: [0, 0.5, 1] });
      expect(plot.getAttribute("data-layout")).toContain('"y1":120');
      await user.click(tab("Timing"));
      expect(screen.getByTestId("series-data_raw")).toHaveTextContent("10,20,30");
      await user.click(tab("Timeseries"));
      expect(screen.getByTestId("plotly-chart")).toBe(plot);
      expect(useProtocolMock).toHaveBeenCalledWith("", false);
    });

    it.each([
      ["a phase over the slot limit", 100_001, 1, 0],
      ["a missing earlier repeat", 2, 2, 1],
    ] as const)("keeps raw readings for %s", async (_, dark, repeats, repeat) => {
      const row = { label: "P", s: repeat, data_raw: [10, 20] };
      const cell = scheduledOutput("2.345");
      cell.data = { set: [row] };
      if (!cell.timing) throw new Error("Missing timing");
      cell.timing.code = [
        {
          set_repeats: repeats,
          v_arrays: [[1, 2]],
          _protocol_set_: [
            {
              label: "P",
              pulses: [dark, 2],
              pulse_distance: [1000, 1000],
              detectors: [[0], ["@s0"]],
              pulsed_lights: [[0], [3]],
              pulse_length: [[0], [30]],
              pulsed_lights_brightness: [[0], [80]],
            },
          ],
        },
      ];
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
      await userEvent.setup().click(tab("Timeseries"));
      expect(screen.getByTestId("series-data_raw")).toHaveTextContent("10,20");
    });

    it("preserves normalized channels in sample order when a pulse interval is missing", async () => {
      const user = userEvent.setup();
      const data = { set: [{ label: "PAM", data_raw: [10, 90, 30, 80, 20, 85] }] };
      const cell = createOutputCell({
        data,
        deviceResults: [{ deviceId: "d", hardware: "2", firmware: "2.345", data }],
        timing: createRunTiming({
          revision: "2",
          code: [
            {
              _protocol_set_: [
                {
                  label: "PAM",
                  pulses: [1, 1, 1],
                  pulse_distance: [1000, 1500],
                  pulsed_lights: Array(3).fill([3, 8]),
                  detectors: Array(3).fill([1, 1]),
                  pulse_length: Array(3).fill([30, 30]),
                  pulsed_lights_brightness: Array(3).fill([80, 80]),
                  nonpulsed_lights: Array(3).fill([2]),
                  nonpulsed_lights_brightness: Array(3).fill([120]),
                },
              ],
            },
          ],
        }),
      });
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
      await user.click(tab("Timeseries"));
      const plot = screen.getByTestId("plotly-chart");
      expect(JSON.parse(plot.dataset.traces ?? "[]")).toMatchObject([
        { x: [1, 3, 5], y: [0, 1, 0.5] },
        { x: [2, 4, 6], y: [1, 0, 0.5] },
      ]);
      expect(plot.dataset.layout).toContain("iot.preview.index");
      expect(plot.dataset.layout).not.toContain("yaxis2");
      await user.click(tab("Timing"));
      expect(screen.getByTestId("series-data_raw")).toHaveTextContent("10,90,30,80,20,85");
    });

    it.each([
      // Unverified firmware: the plan still gives the channel order, not the time,
      // and Timing draws its raw plot beside the hidden, still-mounted Timeseries.
      ["2.345", [10, 20, 30], [0, 0.5, 1], 2],
      // Misaligned readings: nothing to assign, so the raw values stay and Timing
      // shows its details only.
      ["3.211", [10, 20], [10, 20], 1],
    ] as const)(
      "plots unverified or misaligned readings on sample index (%s)",
      async (firmware, readings, y, charts) => {
        render(
          <OutputCellComponent
            cell={scheduledOutput(firmware, [...readings])}
            onUpdate={onUpdate}
            onDelete={onDelete}
          />,
        );
        await userEvent.setup().click(tab("Timeseries"));
        expect(tab("Timing")).toBeInTheDocument();
        const plot = screen.getByTestId("plotly-chart");
        const traces = JSON.parse(plot.dataset.traces ?? "[]") as MockPlotlyTrace[];
        expect(traces[0]).toMatchObject({ x: readings.map((_, i) => i + 1), y });
        expect(plot.dataset.layout).toContain("iot.preview.index");
        await userEvent.setup().click(tab("Timing"));
        expect(screen.getByRole("status")).toBeInTheDocument();
        expect(screen.getAllByTestId("plotly-chart")).toHaveLength(charts);
      },
    );
  });

  describe("multi-device results", () => {
    const deviceResults = [
      { deviceId: "d1", deviceLabel: "Mock MultispeQ 1", data: { device_id: "mock-1", spad: 41 } },
      {
        deviceId: "d2",
        deviceLabel: "Mock MultispeQ 2",
        error: "Mock device failure (simulated)",
      },
      { deviceId: "d3", deviceLabel: "Mock MultispeQ 3", data: { device_id: "mock-3", spad: 44 } },
    ];

    it("renders one block per device with ok/error status", () => {
      const cell = createOutputCell({ data: { device_id: "mock-1" }, deviceResults });
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

      const blocks = screen.getAllByTestId("device-result");
      expect(blocks).toHaveLength(3);
      expect(blocks[0]).toHaveAttribute("data-status", "ok");
      expect(blocks[1]).toHaveAttribute("data-status", "error");
      expect(screen.getByText("Mock MultispeQ 2")).toBeInTheDocument();
      expect(screen.getByText("Mock device failure (simulated)")).toBeInTheDocument();
      // Per-device data renders through the same table view.
      expect(screen.getByText("41")).toBeInTheDocument();
      expect(screen.getByText("44")).toBeInTheDocument();
      // The primary single-device view is suppressed in favour of the blocks.
      expect(screen.getAllByText("device_id")).toHaveLength(2);
    });

    it("keeps per-device tab state independent", async () => {
      const user = userEvent.setup();
      const cell = createOutputCell({ data: { device_id: "mock-1" }, deviceResults });
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

      const jsonTabs = screen.getAllByRole("tab", { name: "output.tabJson" });
      await user.click(jsonTabs[0]);

      // First device shows raw JSON, third still shows its table.
      expect(screen.getByText(/"spad": 41/)).toBeInTheDocument();
      expect(screen.queryByText(/"spad": 44/)).not.toBeInTheDocument();
      expect(screen.getByText("44")).toBeInTheDocument();
    });

    it("falls back to the label-less device id and counts as content", () => {
      const cell = createOutputCell({
        deviceResults: [{ deviceId: "dev-9", data: { v: 1 } }],
      });
      // A single entry keeps the classic single view (no blocks)...
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
      expect(screen.queryAllByTestId("device-result")).toHaveLength(0);
    });

    it("presents product identity and a stable id for a single-device result", () => {
      const cell = createOutputCell({
        data: { value: 1 },
        deviceResults: [
          {
            deviceId: "connection-1",
            deviceLabel: "MSQ-42",
            family: "multispeq",
            data: { value: 1 },
          },
        ],
      });

      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

      expect(screen.getByTestId("single-device-result")).toBeInTheDocument();
      expect(screen.getByText("MultispeQ")).toBeInTheDocument();
      expect(screen.getByText("MSQ-42")).toBeInTheDocument();
    });

    it("uses a reported name before product identity in multi-device results", () => {
      const cell = createOutputCell({
        data: { value: 1 },
        deviceResults: [
          {
            deviceId: "connection-1",
            deviceLabel: "AMB-1",
            deviceName: "Canopy sensor",
            family: "ambit",
            data: { value: 1 },
          },
          {
            deviceId: "connection-2",
            deviceLabel: "AMB-2",
            family: "ambit",
            data: { value: 2 },
          },
        ],
      });

      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

      expect(screen.getByText("Canopy sensor")).toBeInTheDocument();
      expect(screen.getByText("Ambit · AMB-1")).toBeInTheDocument();
      expect(screen.getByText("Ambit")).toBeInTheDocument();
      expect(screen.getByText("AMB-2")).toBeInTheDocument();
    });
  });

  it("shows question answer data when data has an answer field", () => {
    const cell = createOutputCell({ data: { answer: "Yes" } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
    expect(screen.getByText("Yes")).toBeInTheDocument();
  });

  it("renders table/JSON tabs for measurement data and switches between them", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({
      data: [{ time: 1, value: 42 }],
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("time")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
    expect(screen.getByText(/"value": 42/)).toBeInTheDocument();
  });

  it("calls onDelete when the user clicks the clear button", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { answer: "Yes" } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    await user.click(screen.getByTitle("output.clear"));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("hides the clear button and shows data normally in readOnly mode", () => {
    const cell = createOutputCell({ data: { answer: "Yes" } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} readOnly />);

    expect(screen.queryByTitle("output.clear")).not.toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
  });

  it("shows empty state when no data or messages are present", () => {
    const cell = createOutputCell();
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("output.empty")).toBeInTheDocument();
  });

  it("formats short execution times in milliseconds", () => {
    const cell = createOutputCell({ executionTime: 500 });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
    expect(screen.getByText("500ms")).toBeInTheDocument();
  });

  it("renders a key/value table for plain object data (typical protocol output)", () => {
    const cell = createOutputCell({
      data: { device_id: "abc-123", firmware_version: "1.2.3", sample_count: 42 },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("device_id")).toBeInTheDocument();
    expect(screen.getByText("abc-123")).toBeInTheDocument();
    expect(screen.getByText("firmware_version")).toBeInTheDocument();
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
    expect(screen.getByText("sample_count")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
  });

  it("toggles collapse state when the chevron is clicked", async () => {
    const user = userEvent.setup();
    const localOnUpdate = vi.fn();
    const cell = createOutputCell({ data: [{ time: 1, value: 42 }] });
    const { rerender } = render(
      <OutputCellComponent cell={cell} onUpdate={localOnUpdate} onDelete={onDelete} />,
    );

    expect(screen.getByText("time")).toBeInTheDocument();

    await user.click(screen.getByTitle("output.collapse"));
    expect(localOnUpdate).toHaveBeenCalledWith({ ...cell, isCollapsed: true });

    rerender(
      <OutputCellComponent
        cell={{ ...cell, isCollapsed: true }}
        onUpdate={localOnUpdate}
        onDelete={onDelete}
      />,
    );
    expect(screen.queryByText("time")).not.toBeInTheDocument();
    expect(screen.getByTitle("output.expand")).toBeInTheDocument();
  });

  it("renders inline sparklines for numeric-array fields in the table", () => {
    const cell = createOutputCell({
      data: { device_id: "abc", spectrum: [10, 20, 30], baseline: [1, 2, 3] },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByTestId("sparkline-spectrum")).toBeInTheDocument();
    expect(screen.getByTestId("sparkline-baseline")).toBeInTheDocument();
    // Plain string values still render as text, not as charts.
    expect(screen.getByText("abc")).toBeInTheDocument();
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
  });

  it("renders sparklines inside nested rows (MultispeQ-style set[0] payload)", () => {
    const cell = createOutputCell({
      data: { set: [{ ENV: [1, 2, 3], SUN: [10, 20, 30] }], protocol_id: 12 },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByTestId("sparkline-ENV")).toBeInTheDocument();
    expect(screen.getByTestId("sparkline-SUN")).toBeInTheDocument();
  });

  it("expands the full chart below the table when a sparkline is clicked, and closes it again", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({
      data: { spectrum: [10, 20, 30], baseline: [1, 2, 3] },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("sparkline-spectrum"));
    expect(screen.getByTestId("line-chart")).toBeInTheDocument();
    expect(screen.getByTestId("series-spectrum")).toHaveTextContent("10,20,30");

    await user.click(screen.getByRole("button", { name: "output.closeChart" }));
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
  });

  it("clicking the same sparkline a second time toggles the expanded chart off", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { spectrum: [10, 20, 30] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    const trigger = screen.getByTestId("sparkline-spectrum");
    await user.click(trigger);
    expect(screen.getByTestId("line-chart")).toBeInTheDocument();

    await user.click(trigger);
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
  });

  it("switches the expanded chart to a different column on a single click", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { spectrum: [10, 20, 30], baseline: [1, 2, 3] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    await user.click(screen.getByTestId("sparkline-spectrum"));
    expect(screen.getByTestId("series-spectrum")).toBeInTheDocument();

    await user.click(screen.getByTestId("sparkline-baseline"));
    expect(screen.queryByTestId("series-spectrum")).not.toBeInTheDocument();
    expect(screen.getByTestId("series-baseline")).toHaveTextContent("1,2,3");
  });

  it("collapses the expanded chart when the user switches to the JSON tab", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { spectrum: [10, 20, 30] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    await user.click(screen.getByTestId("sparkline-spectrum"));
    expect(screen.getByTestId("line-chart")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();

    // Switching back to Table doesn't auto-restore the chart; the user re-clicks the sparkline.
    await user.click(screen.getByRole("tab", { name: "output.tabTable" }));
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
  });

  it("does not render a sparkline when no field is a numeric array", () => {
    const cell = createOutputCell({ data: { device_id: "abc-123", firmware_version: "1.2.3" } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.queryAllByTestId(/sparkline-/)).toHaveLength(0);
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
    expect(screen.getByText("device_id")).toBeInTheDocument();
  });

  it("renders an array of non-numeric primitives as a comma-joined string in a cell", () => {
    const cell = createOutputCell({
      data: { device_id: "abc", tags: ["alpha", "beta", "gamma"] },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("alpha, beta, gamma")).toBeInTheDocument();
    expect(screen.queryAllByTestId(/sparkline-/)).toHaveLength(0);
  });

  it("renders a nested plain object inside a cell as a sub-table", () => {
    const cell = createOutputCell({
      data: { device: { id: "esp32-c3", firmware: "1.0.0" } },
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("device")).toBeInTheDocument();
    expect(screen.getByText("id")).toBeInTheDocument();
    expect(screen.getByText("esp32-c3")).toBeInTheDocument();
    expect(screen.getByText("firmware")).toBeInTheDocument();
    expect(screen.getByText("1.0.0")).toBeInTheDocument();
  });

  it("renders a top-level primitive data value as plain text in the table tab", () => {
    const cell = createOutputCell({ data: "raw measurement string" });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("raw measurement string")).toBeInTheDocument();
  });

  it("renders a top-level array of primitives via JSON in the table tab", () => {
    const cell = createOutputCell({ data: [1, 2, 3] });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("[1,2,3]")).toBeInTheDocument();
  });

  it("renders nullish entries in a non-numeric array as empty strings", () => {
    const cell = createOutputCell({ data: { tags: ["a", null, "b"] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("a, , b")).toBeInTheDocument();
  });

  it("falls back to the empty-state message when data is an empty object", () => {
    const cell = createOutputCell({ data: {} });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("output.noData")).toBeInTheDocument();
  });

  it("renders an em-dash placeholder for nullish cell values", () => {
    const cell = createOutputCell({ data: { device_id: "abc", missing: null } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("missing")).toBeInTheDocument();
    expect(screen.getByText("\u2014")).toBeInTheDocument();
  });

  it("renders an empty-array placeholder for empty-array cell values", () => {
    const cell = createOutputCell({ data: { device_id: "abc", samples: [] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("samples")).toBeInTheDocument();
    expect(screen.getByText("[]")).toBeInTheDocument();
  });

  it("renders a sparkline for a single-point numeric array (no division by zero)", () => {
    const cell = createOutputCell({ data: { spectrum: [42] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByTestId("sparkline-spectrum")).toBeInTheDocument();
    expect(screen.getByText("n=1")).toBeInTheDocument();
  });

  it("renders a sparkline for a constant-value numeric array (no NaN range)", () => {
    const cell = createOutputCell({ data: { spectrum: [5, 5, 5] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByTestId("sparkline-spectrum")).toBeInTheDocument();
  });

  it("renders multi-row array-of-objects tables with row dividers", () => {
    const cell = createOutputCell({
      data: [
        { time: 1, value: 42 },
        { time: 2, value: 84 },
      ],
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("84")).toBeInTheDocument();
  });

  it("shows a copy button in the JSON view that swaps to a check icon when clicked", async () => {
    const user = userEvent.setup();
    // userEvent.setup() v14 replaces navigator.clipboard with its own stub; re-install ours
    // so we can assert the payload that was copied.
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      writable: true,
      configurable: true,
    });
    const cell = createOutputCell({ data: [{ time: 1, value: 42 }] });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
    const copyButton = screen.getByRole("button", { name: "output.copyJson" });
    expect(copyButton.querySelector(".lucide-copy")).toBeInTheDocument();

    await user.click(copyButton);
    await waitFor(() => {
      expect(copyButton.querySelector(".lucide-check")).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledWith(formatJson(cell.data));
  });

  it("switches the JSON view between the compact and expanded layouts", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const cell = createOutputCell({
      data: [{ time: 1, samples: Array.from({ length: 40 }, (_, i) => i) }],
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
    const compact = formatJson(cell.data, { style: "compact" });
    const expanded = formatJson(cell.data, { style: "expanded" });
    expect(expanded.split("\n").length).toBeGreaterThan(compact.split("\n").length);

    // The rendered text is whitespace-significant, so read the <pre> directly
    // rather than going through getByText, which normalises it.
    const pre = () => document.querySelector("pre")?.textContent;
    expect(pre()).toBe(compact);
    await user.click(screen.getByTestId("json-format-toggle"));
    await waitFor(() => expect(pre()).toBe(expanded));
  });

  it("uses local state to collapse in readOnly mode without mutating persisted state", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { device_id: "abc" } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} readOnly />);

    expect(screen.getByText("device_id")).toBeInTheDocument();
    await user.click(screen.getByTitle("output.collapse"));

    expect(onUpdate).not.toHaveBeenCalled();
    expect(screen.queryByText("device_id")).not.toBeInTheDocument();
    expect(screen.getByTitle("output.expand")).toBeInTheDocument();
  });

  it("keeps the selected tab and pinned chart when the output is collapsed and expanded", async () => {
    const user = userEvent.setup();
    const cell = createOutputCell({ data: { spectrum: [10, 20, 30] } });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} readOnly />);
    const toggle = async () => {
      await user.click(screen.getByTitle("output.collapse"));
      await user.click(screen.getByTitle("output.expand"));
    };

    await user.click(screen.getByTestId("sparkline-spectrum"));
    await toggle();
    expect(screen.getByTestId("series-spectrum")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
    await toggle();
    expect(screen.getByRole("tab", { name: "output.tabJson" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("renders an array of objects with primitive rows without throwing", () => {
    const cell = createOutputCell({
      data: [{ time: 1, value: 42 }, "broken-row", null, { time: 2, value: 84 }],
    });
    render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);

    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("84")).toBeInTheDocument();
    // Non-object rows render as em-dash placeholders in every column.
    expect(screen.getAllByText("\u2014").length).toBeGreaterThanOrEqual(4);
  });

  describe("Timeseries tab (multispeq)", () => {
    function multispeqProtocolCode() {
      return [
        {
          v_arrays: [[3]],
          _protocol_set_: [
            {
              label: "ABS",
              pulses: ["@n0:0"],
              pulse_distance: [1000],
              detectors: [[3]],
              pulsed_lights: [[1]],
              nonpulsed_lights: [[2]],
              nonpulsed_lights_brightness: [[100]],
            },
          ],
        },
      ];
    }

    function multispeqOutput() {
      return {
        sample_raw: JSON.stringify([
          { set: [{ label: "ABS", data_raw: [10, 20, 30], pi: [2, 100, 1] }] },
        ]),
      };
    }

    it("offers a diagnostic when raw measurement data has no source protocol", async () => {
      const cell = createOutputCell({ data: multispeqOutput() });
      render(<OutputCellComponent cell={cell} onUpdate={onUpdate} onDelete={onDelete} />);
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.timeseriesError")).toBeInTheDocument();
    });

    it.each(["generic", "ambit", "ambyte", undefined])(
      "detects MultispeQ data despite family %s",
      async (family) => {
        const proto = createProtocolCell();
        const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
        useProtocolMock.mockReturnValue({
          data: { family, code: multispeqProtocolCode() },
          isLoading: false,
        });
        render(
          <OutputCellComponent
            cell={cell}
            onUpdate={onUpdate}
            onDelete={onDelete}
            producer={proto}
          />,
        );
        await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
        expect(screen.getByTestId("series-ABS · 530 nm (green, body) [10-30]")).toHaveTextContent(
          "0,0.5,1",
        );
      },
    );

    it("does not show the Timeseries tab when output data is not a multispeq payload", () => {
      const proto = createProtocolCell();
      const cell = createOutputCell({
        data: { device_id: "abc", firmware: "1.0" },
        producedBy: proto.id,
      });
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: multispeqProtocolCode() },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      expect(screen.queryByRole("tab", { name: "output.tabTimeseries" })).not.toBeInTheDocument();
    });

    it("shows a Timeseries tab and decodes detectors into a chart for multispeq output", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: multispeqProtocolCode() },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );

      const tab = screen.getByRole("tab", { name: "output.tabTimeseries" });
      await user.click(tab);

      // Decoded series name follows "<sub_protocol> · <led label> [vmin-vmax]";
      // values are normalised 0..1.
      expect(screen.getByTestId("plotly-chart")).toBeInTheDocument();
      expect(screen.getByTestId("series-ABS · 530 nm (green, body) [10-30]")).toHaveTextContent(
        "0,0.5,1",
      );
    });

    it.each(["json", "yaml"] as const)(
      "decodes a saved %s command without fetching a protocol",
      async (format) => {
        const producer = createCommandCell({
          payload: { format, content: JSON.stringify(multispeqProtocolCode()) },
        });
        useProtocolMock.mockReturnValue({ isLoading: true });
        render(
          <OutputCellComponent
            cell={createOutputCell({ data: multispeqOutput(), producedBy: producer.id })}
            producer={producer}
            readOnly
            onUpdate={onUpdate}
            onDelete={onDelete}
          />,
        );
        await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
        expect(useProtocolMock).toHaveBeenCalledWith("", false);
        expect(screen.getByTestId("series-ABS · 530 nm (green, body) [10-30]")).toHaveTextContent(
          "0,0.5,1",
        );
        expect(screen.getByTestId("plotly-chart").getAttribute("data-layout")).toContain(
          "output.multispeqTimeseriesXAxis",
        );
      },
    );

    it("keeps malformed inline commands readable with a timing diagnostic", async () => {
      render(
        <OutputCellComponent
          cell={createOutputCell({ data: multispeqOutput() })}
          producer={createCommandCell({ payload: { format: "json", content: "{" } })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.timeseriesError")).toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
      expect(document.querySelector("pre")?.textContent).toContain("data_raw");
    });

    it("shows a protocol mismatch instead of silently omitting extra records", async () => {
      const code = multispeqProtocolCode();
      const producer = createCommandCell({
        payload: {
          format: "json",
          content: JSON.stringify([{ ...code[0], set_repeats: 1 }]),
        },
      });
      render(
        <OutputCellComponent
          cell={createOutputCell({
            data: {
              sample_raw: [
                {
                  set: [
                    { label: "ABS", data_raw: [10, 20, 30] },
                    { label: "ABS", data_raw: [40, 50, 60] },
                  ],
                },
              ],
            },
          })}
          producer={producer}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByRole("status")).toHaveTextContent("output.multispeqProtocolMismatch");
      expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
      expect(document.querySelector("pre")?.textContent).toContain("60");
    });

    it("renders both supported instruments in a mixed payload", async () => {
      render(
        <OutputCellComponent
          cell={createOutputCell({ data: { ...multispeqOutput(), data: createAmbitTrace() } })}
          producer={createCommandCell({
            payload: { format: "json", content: JSON.stringify(multispeqProtocolCode()) },
          })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByTestId("series-ABS · 530 nm (green, body) [10-30]")).toBeInTheDocument();
      expect(screen.getByTestId("series-output.ambitChannels.fluo_630_signal")).toHaveTextContent(
        "120,160,140",
      );
    });

    it("uses a pinned protocol snapshot instead of the live protocol", async () => {
      const producer = createProtocolCell();
      useProtocolMock.mockReturnValue({ data: { code: [] }, isLoading: true });
      render(
        <OutputCellComponent
          cell={createOutputCell({ data: multispeqOutput() })}
          producer={producer}
          protocolSnapshot={{ code: multispeqProtocolCode() }}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      expect(useProtocolMock).toHaveBeenCalledWith(producer.payload.protocolId, false);
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByTestId("plotly-chart")).toBeInTheDocument();
    });

    it("does not fetch a live fallback when a pinned protocol is missing", async () => {
      const producer = createProtocolCell();
      useProtocolMock.mockReturnValue({
        data: { code: multispeqProtocolCode() },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={createOutputCell({ data: multispeqOutput() })}
          producer={producer}
          protocolSnapshot={null}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.timeseriesError")).toBeInTheDocument();
      expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
    });

    it("shows unpaired raw channels with descriptive axes and preserves values", async () => {
      render(
        <OutputCellComponent
          cell={createOutputCell({ data: createAmbitTrace() })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.ambitRatioUnavailable.missing")).toBeInTheDocument();
      const charts = screen.getAllByTestId("plotly-chart");
      expect(charts).toHaveLength(2);
      expect(screen.getByTestId("series-output.ambitChannels.fluo_630_signal")).toHaveTextContent(
        "120,160,140",
      );
      expect(screen.getByTestId("series-output.ambitChannels.leaf_temp")).toHaveTextContent(
        "23.5,23.7",
      );
      expect(charts[1]).toHaveAttribute(
        "data-layout",
        expect.stringContaining("output.ambitChannels.fluo_630_signal (output.ambitCounts)"),
      );
      expect(charts[1]).toHaveAttribute("data-traces", expect.stringContaining('"x":[0,0.1,0.2]'));
    });

    it("leads with fluorescence/reference and summarizes a single temperature reading", async () => {
      const data = createAmbitTrace({
        series: {
          fluo_630_signal: { u: "count", t: [0, 0.1, 0.4], v: [10, 60, 80] },
          fluo_630_ref: { u: "count", t: [0, 0.1, 0.4], v: [100, 200, 400] },
          leaf_temp: { u: "Cel", t: [0], v: [25.1] },
        },
      });
      render(
        <OutputCellComponent
          cell={createOutputCell({ data })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      await userEvent.setup().click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByTestId("series-output.ambitChannels.fluorescence")).toHaveTextContent(
        "0.1,0.3,0.2",
      );
      expect(screen.getAllByTestId("plotly-chart")[0]).toHaveAttribute(
        "data-layout",
        expect.stringContaining("output.ambitRatioAxis"),
      );
      expect(screen.getByText(/25.1 °C/)).toBeInTheDocument();
      expect(screen.queryByTestId("series-output.ambitChannels.leaf_temp")).not.toBeInTheDocument();
      expect(screen.getByText("output.ambitRawChannels").closest("details")).not.toHaveAttribute(
        "open",
      );
      expect(screen.getAllByTestId("plotly-chart")).toHaveLength(1);
      const user = userEvent.setup();
      await user.click(screen.getByText("output.ambitRawChannels"));
      await waitFor(() => expect(screen.getAllByTestId("plotly-chart")).toHaveLength(3));
      expect(screen.getByTestId("series-output.ambitChannels.fluo_630_signal")).toHaveTextContent(
        "10,60,80",
      );
      await user.click(screen.getByText("output.ambitRawChannels"));
      await waitFor(() => expect(screen.getAllByTestId("plotly-chart")).toHaveLength(1));
    });

    it("keeps invalid Ambit series readable in JSON and explains why they cannot be plotted", async () => {
      const data = createAmbitTrace({ series: { bad: { u: "count", v: [1, 2], t: [0] } } });
      render(
        <OutputCellComponent
          cell={createOutputCell({ data })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.ambitProblems.invalid")).toBeInTheDocument();
      expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "output.tabJson" }));
      expect(document.querySelector("pre")?.textContent).toContain('"ambit.trace/3"');
    });

    it("detects each device result independently even when primary data is absent", async () => {
      render(
        <OutputCellComponent
          cell={createOutputCell({
            data: null,
            deviceResults: [
              {
                deviceId: "one",
                deviceLabel: "Ambit one",
                family: "generic",
                data: createAmbitTrace(),
              },
              { deviceId: "two", deviceLabel: "Scalar", family: "multispeq", data: { par: 12 } },
              {
                deviceId: "three",
                deviceLabel: "Ambit two",
                data: { sample: [{ set: [createAmbitTrace()] }] },
              },
            ],
          })}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />,
      );
      const tabs = screen.getAllByRole("tab", { name: "output.tabTimeseries" });
      expect(tabs).toHaveLength(2);
      await userEvent.setup().click(tabs[1]);
      expect(screen.getAllByTestId("plotly-chart")).toHaveLength(2);
    });

    it("shows a loading placeholder while the source protocol is being fetched", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
      // Raw data identifies the visualization before the protocol has loaded.
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: undefined },
        isLoading: true,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.loadingProtocol")).toBeInTheDocument();
    });

    it("shows the decode-error placeholder when the protocol code is missing", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
      // Recognized raw data still needs a source protocol to reconstruct time.
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: undefined },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.timeseriesError")).toBeInTheDocument();
    });

    it("shows the empty placeholder when decoding succeeds but emits no detector data", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      // Sample with a sub-protocol whose label has no protocol set entry, so
      // outputs come back empty after decoding.
      const cell = createOutputCell({
        data: {
          sample_raw: JSON.stringify([
            { set: [{ label: "UNKNOWN_PROTOCOL_LABEL", data_raw: [] }] },
          ]),
        },
        producedBy: proto.id,
      });
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: multispeqProtocolCode() },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByText("output.timeseriesEmpty")).toBeInTheDocument();
    });

    it("decodes a protocol passed in already-unwrapped (object, not single-element array) form", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
      // Pick the inner ProtocolJson object directly, since pickProtocolJson should
      // accept it as-is (the code field can be either a 1-element array or
      // the inner dict, depending on how the protocol was saved).
      const inner = multispeqProtocolCode()[0];
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: inner },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByTestId("plotly-chart")).toBeInTheDocument();
    });

    it("collapses repeated actinic brightness across phases into a min-max range entry", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      // Protocol with two phases at different actinic brightnesses for the same LED.
      const code = [
        {
          v_arrays: [[3, 3]],
          _protocol_set_: [
            {
              label: "ABS",
              pulses: ["@n0:0", "@n0:1"],
              pulse_distance: [1000, 1000],
              detectors: [[3], [3]],
              pulsed_lights: [[1], [1]],
              nonpulsed_lights: [[2], [2]],
              nonpulsed_lights_brightness: [[100], [500]],
            },
          ],
        },
      ];
      const cell = createOutputCell({
        data: {
          sample_raw: JSON.stringify([
            { set: [{ label: "ABS", data_raw: [10, 20, 30, 40, 50, 60] }] },
          ]),
        },
        producedBy: proto.id,
      });
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      // The light legend collapses 100 + 500 µmol on LED 2 into a single trace
      // whose label carries the brightness range; this exercises the min/max
      // update branches in buildLightLegendTraces.
      const seriesAttr = screen.getByTestId("plotly-chart").getAttribute("data-series") ?? "";
      expect(seriesAttr).toMatch(/100-500 µmol/);
    });

    it("decodes a protocol passed wrapped under a `protocol_json` field", async () => {
      const user = userEvent.setup();
      const proto = createProtocolCell();
      const cell = createOutputCell({ data: multispeqOutput(), producedBy: proto.id });
      // The bundled-protocol shape has the inner dict under .protocol_json;
      // the picker should unwrap it.
      const inner = multispeqProtocolCode()[0];
      useProtocolMock.mockReturnValue({
        data: { family: "multispeq", code: { protocol_json: inner } },
        isLoading: false,
      });
      render(
        <OutputCellComponent
          cell={cell}
          onUpdate={onUpdate}
          onDelete={onDelete}
          producer={proto}
        />,
      );
      await user.click(screen.getByRole("tab", { name: "output.tabTimeseries" }));
      expect(screen.getByTestId("plotly-chart")).toBeInTheDocument();
    });
  });
});
