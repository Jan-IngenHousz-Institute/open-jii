import { expect, it } from "vitest";

import { MODEL, PROFILE } from "@repo/multispeq-protocol/schedule";

import { scheduledFigure } from "./scheduled-figure";
import { scheduledSeries } from "./scheduled-series";

const probe = {
  label: "PAM",
  pulses: [2],
  pulse_distance: [1000],
  pulsed_lights: [[3]],
  detectors: [[1]],
  pulse_length: [[30]],
  pulsed_lights_brightness: [[80]],
  nonpulsed_lights: [[2]],
  nonpulsed_lights_brightness: [[120]],
};
function run(block: object, samples: number, header: object = {}, pi?: number[]) {
  const timing = {
    model: MODEL,
    profile: PROFILE,
    revision: "1",
    code: [{ ...header, _protocol_set_: [{ ...probe, ...block }] }],
  };
  const set = Array.from({ length: samples }, (_, i) => ({
    label: "PAM",
    data_raw: [1000 + i * 4000, 1100 + i * 4000],
    pi: i === 0 ? pi : undefined,
  }));
  const series = scheduledSeries({ set }, timing, true);
  expect(series.matched).toBe(true);
  const figure = scheduledFigure(series, timing);
  if (!figure) throw new Error("Missing scheduled figure");
  return figure;
}

it("cycles set variables and distinguishes the detector traces for each occurrence", () => {
  const { inputs, outputs } = run({ nonpulsed_lights_brightness: [["@s0"]] }, 4, {
    set_repeats: 4,
    v_arrays: [[100, 500]],
  });
  const lights = inputs.filter((i) => i.light_type === "actinic");
  expect(lights.map((i) => i.brightness)).toEqual([100, 500, 100, 500]);
  expect(lights.map((i) => i.sub_protocol)).toEqual(["PAM #0", "PAM #1", "PAM #2", "PAM #3"]);
  expect(outputs.map((o) => o.sub_protocol)).toEqual(
    lights.flatMap((i) => [i.sub_protocol, i.sub_protocol]),
  );
});

it("uses the inner repeat for both the actinic LED and its intensity", () => {
  const { inputs } = run(
    { protocol_repeats: 2, nonpulsed_lights: [["@p0"]], nonpulsed_lights_brightness: [["@p1"]] },
    2,
    {
      v_arrays: [
        [2, 9],
        [120, 300],
      ],
    },
  );
  expect(
    inputs.filter((i) => i.light_type === "actinic").map((i) => [i.led, i.brightness]),
  ).toEqual([
    [2, 120],
    [9, 300],
  ]);
});

it("uses recorded brightness, carrying ambient readings across blocks without changing the schedule", () => {
  const { inputs } = run(
    { pre_illumination: [2, "@s0", 500], nonpulsed_lights_brightness: [["light_intensity"]] },
    2,
    { set_repeats: 2, v_arrays: [[50, 100]] },
    [2, 333, 700],
  );
  expect(inputs[0]).toMatchObject({ brightness: 333, t_start_us: 0, t_end_us: 500000 });
  expect(inputs.filter((i) => i.light_type === "actinic").map((i) => i.brightness)).toEqual([
    333, 333,
  ]);
});

it("maps each pre-illumination tuple to its own scheduled step", () => {
  const { inputs } = run(
    {
      pre_illumination: [
        [2, 400, 300],
        [1, 200, 200],
      ],
    },
    1,
  );
  expect(inputs.filter((i) => i.light_type === "pre_illumination")).toMatchObject([
    { led: 2, brightness: 400, t_start_us: 0, t_end_us: 300000 },
    { led: 1, brightness: 200, t_start_us: 300000, t_end_us: 500000 },
  ]);
});

it("holds only actinic light through scheduled waits, without adding a detector sample", () => {
  const { inputs, outputs } = run({ protocols_delay: 1 }, 2, { set_repeats: 2 });
  expect(inputs.filter((i) => i.light_type === "actinic").map((i) => i.t_end_us)).toEqual([
    3000, 5000,
  ]);
  expect(inputs.filter((i) => i.light_type === "measuring").map((i) => i.t_end_us)).toEqual([
    2000, 5000,
  ]);
  expect(outputs.map((o) => o.timestamp_us)).toEqual([500, 1500, 3500, 4500]);
});
