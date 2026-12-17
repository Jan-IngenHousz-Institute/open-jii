import { render, screen, userEvent } from "@/test/test-utils";
import { expect, it, vi } from "vitest";
import { scheduledSeries } from "~/lib/multispeq/scheduled-series";

import { MODEL, PROFILE } from "@repo/multispeq-protocol/schedule";

import { ScheduledPlot } from "./scheduled-plot";

vi.mock("~/components/charts/plotly-chart", () => ({
  PlotlyChart: ({ layout, data }: { layout: Record<string, unknown>; data: unknown[] }) => (
    <div data-testid="axes" data-traces={JSON.stringify(data)}>
      {Object.keys(layout)
        .filter((key) => key.startsWith("yaxis"))
        .join(",")}
    </div>
  ),
}));

const timing = {
  model: MODEL,
  profile: PROFILE,
  revision: "1",
  code: [
    {
      pulses: [2],
      pulse_distance: [1000],
      pulsed_lights: [[3]],
      detectors: [[1]],
      pulse_length: [[30]],
      pulsed_lights_brightness: [[80]],
    },
  ],
};
const data = { set: [{ data_raw: [5, 6] }] };

it("draws alternating LED slots including detector-free light and dark gaps after pre-illumination", () => {
  const code = [
    {
      ...timing.code[0],
      pre_illumination: [2, 50, 5],
      pulsed_lights: [[3, 0, 4]],
      detectors: [[1, 0, 0]],
      pulse_length: [[30, 0, 30]],
      pulsed_lights_brightness: [[80, 0, 80]],
    },
  ];
  render(<ScheduledPlot series={scheduledSeries(data, { ...timing, code }, true)} />);
  expect(screen.getByText("iot.preview.ledHold")).toBeVisible();
  const traces: unknown = JSON.parse(screen.getByTestId("axes").dataset.traces ?? "[]");
  expect(traces).toMatchObject([
    { x: [5.5, 8.5] },
    {
      name: "LED",
      connectgaps: false,
      x: [0, 5, null, 5, 6, null, 7, 8, null, 8, 9, null, 10, 11, null],
      y: [2, 2, null, 3, 3, null, 4, 4, null, 3, 3, null, 4, 4, null],
    },
  ]);
});

it("omits the LED axis key on an unverified device and when switching to sample order", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<ScheduledPlot series={scheduledSeries(data, timing, false)} />);
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  rerender(<ScheduledPlot series={scheduledSeries(data, timing, true)} />);
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis,yaxis2$/);
  await user.click(screen.getByRole("button", { name: "iot.preview.index" }));
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  await user.click(screen.getByRole("button", { name: "iot.preview.inferred" }));
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis,yaxis2$/);
});

it("shows a clock-only measurement without inventing a trace", () => {
  const code = [{ e_time: 0 }, { protocols_pre_delay: 12 }, { e_time: 0 }];
  const set = [{ e_time: [0, 32] }, {}, { e_time: [0, 49] }];
  render(<ScheduledPlot series={scheduledSeries({ set }, { ...timing, code }, true)} />);
  expect(screen.queryByTestId("axes")).toBeNull();
  expect(screen.getByRole("table")).toHaveTextContent("12 ms17 ms");
  expect(screen.getByText("output.timeseriesEmpty")).toBeVisible();
});

it("compares only matching intervals while keeping partially scheduled readings on sample index", () => {
  const run = {
    ...timing,
    code: [
      {
        _protocol_set_: [
          { label: "Start", e_time: 0 },
          { ...timing.code[0], environmental: [["thp"]] },
          { label: "End", e_time: 0 },
        ],
      },
    ],
  };
  const measured = {
    set: [{ label: "Start", e_time: [0, 231] }, data.set[0], { label: "End", e_time: [0, 350] }],
  };
  const { rerender } = render(
    <ScheduledPlot series={scheduledSeries(measured, run, true)} hostMs={155} />,
  );
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  expect(screen.getByRole("table")).toHaveTextContent("iot.preview.partial");
  expect(screen.getByRole("table")).toHaveTextContent("2 ms119 ms");
  expect(screen.getByText("155 ms")).toBeVisible();
  rerender(<ScheduledPlot series={scheduledSeries(measured, run, false)} />);
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.getByText("119 ms")).toBeVisible();
});

it("keeps host elapsed time separate when e_time was never requested", () => {
  render(<ScheduledPlot series={scheduledSeries(data, timing, true)} hostMs={33} />);
  expect(screen.getByText("33 ms")).toBeVisible();
  expect(screen.getByText("iot.preview.noSpan")).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});
