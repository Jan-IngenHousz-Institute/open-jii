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
});
