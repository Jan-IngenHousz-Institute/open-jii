import { render, screen, userEvent } from "@/test/test-utils";
import { expect, it, vi } from "vitest";

import { MODEL, PROFILE } from "@repo/multispeq-protocol/schedule";

import { ScheduledPlot } from "./scheduled-plot";

vi.mock("~/components/charts/plotly-chart", () => ({
  PlotlyChart: ({ layout }: { layout: Record<string, unknown> }) => (
    <div data-testid="axes">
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

it("omits the LED axis key on an unverified device and when switching to sample order", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<ScheduledPlot data={data} timing={timing} verified={false} />);
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  rerender(<ScheduledPlot data={data} timing={timing} verified />);
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis,yaxis2$/);
  await user.click(screen.getByRole("button", { name: "iot.preview.index" }));
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  await user.click(screen.getByRole("button", { name: "iot.preview.inferred" }));
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis,yaxis2$/);
});

it("shows a clock-only measurement without inventing a trace", () => {
  const code = [{ e_time: 0 }, { protocols_pre_delay: 12 }, { e_time: 0 }];
  const set = [{ e_time: [0, 32] }, {}, { e_time: [0, 49] }];
  render(<ScheduledPlot data={{ set }} timing={{ ...timing, code }} verified />);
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
  const { rerender } = render(<ScheduledPlot data={measured} timing={run} verified hostMs={155} />);
  expect(screen.getByTestId("axes")).toHaveTextContent(/^yaxis$/);
  expect(screen.getByRole("table")).toHaveTextContent("iot.preview.partial");
  expect(screen.getByRole("table")).toHaveTextContent("2 ms119 ms");
  expect(screen.getByText("155 ms")).toBeVisible();
  rerender(<ScheduledPlot data={measured} timing={run} verified={false} />);
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.getByText("119 ms")).toBeVisible();
});

it("keeps host elapsed time separate when e_time was never requested", () => {
  render(<ScheduledPlot data={data} timing={timing} verified hostMs={33} />);
  expect(screen.getByText("33 ms")).toBeVisible();
  expect(screen.getByText("iot.preview.noSpan")).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});
