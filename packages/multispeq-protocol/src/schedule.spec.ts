import { expect, it } from "vitest";

import { matchesProfile, runnable, schedule } from "./schedule.ts";

it("always applies the device baseline even without the optional strict schema", () => {
  const pulse = { pulses: [1], pulse_distance: [1000], pulsed_lights: [[1]] };
  for (const invalid of [
    [],
    [{}],
    [null],
    [{ _protocol_set_: [] }],
    [{ _protocol_set_: [{}] }],
    [{ _protocol_set_: [{ _protocol_set_: [pulse] }] }],
    [pulse, { _protocol_set_: [pulse] }],
    [{ pulses: "bad" }],
    [{ ...pulse, pulse_distance: [-1] }],
    [{ ...pulse, pulses: [-1] }],
    [{ ...pulse, pulsed_lights: [1] }],
    [{ ...pulse, pulsed_lights: [[11]] }],
    [{ ...pulse, pulse_distance: ["@s0"] }],
    [{ pulses: [1], pulsed_lights: [[1]] }],
    [
      {
        set_repeats: 2,
        v_arrays: [[1, 11]],
        _protocol_set_: [{ ...pulse, pulsed_lights: [["@s0"]] }],
      },
    ],
  ])
    expect(runnable(invalid, "multispeq")).toBe(false);
  expect(runnable([{ ...pulse, custom: 1 }], "multispeq")).toBe(true);
  expect(runnable([{ label: "Start", e_time: 0 }, pulse])).toBe(true);
  expect(runnable([{ pulses: "custom" }], "generic")).toBe(true);
});

it("requires both device revisions for the offline profile", () => {
  const device = { firmwareVersion: "3.211", raw: { device_version: 2 } };
  expect(matchesProfile(device)).toBe(true);
  expect(matchesProfile({ ...device, raw: { device_version: "2" } })).toBe(true);
  expect(matchesProfile({ ...device, raw: { device_version: 1 } })).toBe(false);
  expect(matchesProfile({ ...device, firmwareVersion: "2.345" })).toBe(false);
  expect(matchesProfile()).toBe(false);
});

const probe = {
  label: "Probe",
  pulses: [10],
  pulse_distance: ["@s0"],
  pulsed_lights: [[3]],
  detectors: [[1]],
  pulse_length: [[30]],
  pulsed_lights_brightness: [[80]],
};
const fixture = (extra: object = {}) => [
  { set_repeats: 4, v_arrays: [[1000, 2000]], _protocol_set_: [{ ...probe, ...extra }] },
];
it("keeps nominal trains, setup and conditional delays separate", () => {
  expect(schedule(fixture()).totalUs).toBe(60000);
  const plan = schedule(fixture({ protocols_delay: 250 }));
  expect(plan).toMatchObject({ totalUs: 810000, setupUs: 10000, samples: 40, issues: [] });
  expect(plan.steps.filter((s) => s.kind === "pulse").map((s) => s.startUs)).toEqual([
    0, 260000, 530000, 790000,
  ]);
  expect(schedule(fixture({ protocols_delay: 250, do_when: [2, 4] })).totalUs).toBe(290000);
});
it("bounds work and preserves downstream uncertainty", () => {
  expect(schedule(fixture({ protocol_repeats: 1e12 })).partial).toBe(true);
  const plan = schedule(fixture({ par_led_start_on_open: 1 }));
  expect(plan).toMatchObject({ partial: true, totalUs: 60000 });
  expect(plan.steps[plan.steps.length - 1]?.startUs).toBeNull();
});
it("keeps a large valid run available while checking blocks beyond the preview", () => {
  const long = {
    set_repeats: 1000,
    v_arrays: [[1000]],
    _protocol_set_: [
      probe,
      {
        ...probe,
        label: "B",
        pulses: [10, 10, 10],
        pulse_distance: [1000, 1000, 1000],
        pulsed_lights: [[3], [3], [3]],
        detectors: [[1], [1], [1]],
        pulse_length: [[30], [30], [30]],
        pulsed_lights_brightness: [[80], [80], [80]],
      },
    ],
  };
  expect(schedule([long])).toMatchObject({
    partial: true,
    canRun: true,
    issues: [{ rule: "multispeq.limit" }],
  });
  expect(runnable([long])).toBe(true);
  expect(runnable([long, { _protocol_set_: [{ pulses: [1], pulsed_lights: [[1]] }] }])).toBe(false);
  expect(runnable([long, { _protocol_set_: [probe] }])).toBe(false);
  expect(runnable([long, { _protocol_set_: [{ pulsed_lights: [[11]] }] }])).toBe(false);
  const late = {
    set_repeats: 2,
    v_arrays: [[3, 11]],
    _protocol_set_: [{ ...probe, pulse_distance: [1000], pulsed_lights: [["@s0"]] }],
  };
  expect(runnable([long, late])).toBe(false);
  expect(runnable([long, { ...late, v_arrays: [[3, 4]] }])).toBe(true);
  expect(runnable([{ _protocol_set_: Array(50000).fill({ e_time: 0 }) }])).toBe(false);
});
it("skips zero-count cycles and warns about the firmware's one microsecond minimum", () => {
  expect(schedule(fixture({ pulses: [0] }))).toMatchObject({
    totalUs: 0,
    samples: 0,
    canRun: true,
    partial: false,
    issues: [],
  });
  expect(schedule(fixture({ pulse_distance: [0] }))).toMatchObject({
    totalUs: 40,
    samples: 40,
    canRun: true,
    issues: [{ rule: "multispeq.interval" }],
  });
});
it("retains explicit clock boundaries by repeat even when absolute start times are unknown", () => {
  const { records } = schedule([
    {
      set_repeats: 2,
      v_arrays: [[1000, 2000]],
      _protocol_set_: [
        { e_time: 0 },
        { ...probe, environmental: [["thp"]], protocols_delay: 30 },
        { e_time: 0, measurements_delay: 5 },
      ],
    },
  ]);
  expect(records.map((r) => [r.repeat, r.markerKnownUs])).toEqual([
    [0, 0],
    [0, undefined],
    [0, 40000],
    [1, 45000],
    [1, undefined],
    [1, 95000],
  ]);
  expect(records[3].path).toBe("/0/_protocol_set_/0");
  expect(schedule([{ e_time: 0 }]).records[0].path).toBe("/0");
});
it("warns without changing negative drive or LED 0", () => {
  const p = schedule(
    fixture({
      pulsed_lights: [[0, 10, 11]],
      detectors: [[0, 1, 1]],
      pulsed_lights_brightness: [[-90, 0, 10]],
      pulse_length: [[0, 30, 30]],
    }),
  );
  expect(p).toMatchObject({ totalUs: 180000, samples: 80 });
  expect(p.issues).toEqual([
    expect.objectContaining({
      rule: "multispeq.light.range",
      path: "/0/_protocol_set_/0/pulsed_lights/0/2",
    }),
  ]);
});
it("reports ambiguous, missing and out-of-row references", () => {
  for (const ref of ["@n0:2", "@n10:2", "@s1"])
    expect(schedule(fixture({ pulse_length: [[ref]] })).issues[0]?.rule).toBe(
      "multispeq.reference",
    );
});
it("uses the selected row even when inherited from a previous block", () => {
  const block = {
    ...probe,
    pulses: [1, 1],
    pulsed_lights: [[1], [1]],
    detectors: [[1], [1]],
    pulse_distance: [1000, 5000],
  };
  expect(schedule([block]).totalUs).toBe(2000);
  expect(
    schedule([
      {
        _protocol_set_: [
          { ...block, nonpulsed_lights_brightness: [[1], [1]] },
          { ...probe, pulse_distance: [1000] },
        ],
      },
    ]),
  ).toMatchObject({ partial: true, totalUs: 6000 });
});
it("uses inner repeats and counts averages once for output", () => {
  const p = schedule([
    {
      v_arrays: [[1000, 2000]],
      _protocol_set_: [
        {
          ...probe,
          pulse_distance: ["@p0"],
          protocols: 1,
          protocol_repeats: 2,
          averages: 1,
          protocol_averages: 2,
          protocols_pre_delay: 7,
          averages_delay: 3,
          pre_illumination: [
            [1, 50, 5],
            [2, 50, 10],
          ],
        },
      ],
    },
  ]);
  expect(p).toMatchObject({
    samples: 20,
    totalUs: 146000,
    pulseUs: 60000,
    waitUs: 26000,
    illuminationUs: 60000,
    partial: true,
  });
  expect(p.issues.some((i) => i.rule === "multispeq.serial")).toBe(true);
});
it("handles an updated outer bound, final set delay and negative selection", () => {
  const p = schedule(fixture({ measurements: 2, measurements_delay: 50 }));
  expect(p.totalUs).toBe(130000);
  expect(schedule(fixture({ do_when: [-1] })).totalUs).toBe(0);
  expect(schedule(fixture({ do_once: -2 })).totalUs).toBe(10000);
  expect(schedule(fixture({ do_when: [7] })).issues[0]?.rule).toBe("multispeq.never");
});
it("distinguishes device-dependent values, disabled gates, and integer-only readers", () => {
  const p = schedule(
    fixture({
      pulse_distance: ["p_light"],
      open_close_start: 0,
      number_samples: ["@s0"],
      do_when: ["2"],
    }),
  );
  expect(p.issues.filter((i) => i.rule === "multispeq.field.integer")).toHaveLength(2);
  expect(schedule(fixture({ pulse_distance: ["p_light"] }))).toMatchObject({
    partial: true,
    pulseUs: 0,
  });
  expect(schedule(fixture({ open_close_start: 0 })).partial).toBe(false);
  expect(schedule(fixture({ open_close_start: 1 })).partial).toBe(true);
  expect(schedule([{ environmental: [["temperatur"]] }]).issues[0]?.path).toBe(
    "/0/environmental/0/0",
  );
});
it("counts encoded bytes in text slots and leaves extension keys intact", () => {
  const code = [
    {
      v_arrays: [["é".repeat(7) + "x", "é".repeat(8)]],
      _protocol_set_: [{ label: "A", "a/b~": 1 }],
    },
  ];
  expect(schedule(code).issues.map((i) => i.path)).toEqual([
    "/0/v_arrays/0/1",
    "/0/_protocol_set_/0/a~1b~0",
  ]);
});
it("checks lights that only cross the profile limit in a later repeat", () => {
  const result = schedule(
    fixture({ pulse_distance: [1000], pulsed_lights: [["@s0"]] }).map((h) => ({
      ...h,
      v_arrays: [[1, 11]],
    })),
  );
  expect(result.issues).toContainEqual(
    expect.objectContaining({
      rule: "multispeq.light.range",
      path: "/0/_protocol_set_/0/pulsed_lights/0/0",
    }),
  );
});
it("warns for malformed environmental names even with shadowed properties", () => {
  expect(schedule([{ environmental: [[{ toString: 0 }]] }]).issues[0]?.rule).toBe(
    "multispeq.sensor",
  );
});
it("checks one-based selection against original repeats, including after bound changes", () => {
  expect(schedule(fixture({ do_when: [] })).records).toHaveLength(0);
  expect(schedule(fixture({ do_once: 0 })).records).toHaveLength(4);
  expect(
    schedule([
      { set_repeats: 4, _protocol_set_: [{ measurements: 2 }, { label: "B", do_once: -3 }] },
    ]).records.map((r) => r.label),
  ).toEqual(["", "", "B"]);
});
it("wraps flat blocks once and ignores misplaced headers in both forms", () => {
  const a = { ...probe, pulse_distance: [1000], protocols_delay: 50, measurements_delay: 90 };
  const b = { ...probe, pulse_distance: [1000] };
  const flat = schedule([{ ...a, set_repeats: 9, v_arrays: [[1]] }, b]);
  expect(flat.totalUs).toBe(70000);
  expect(flat.issues.map((i) => i.path)).toEqual(["/0/set_repeats", "/0/v_arrays"]);
  expect(schedule([{ ...probe, v_arrays: [[1000]] }]).pulseUs).toBe(0);
  const wrapped = schedule([{ measurements: 10, measurements_delay: 55, _protocol_set_: [a, b] }]);
  expect(wrapped.totalUs).toBe(70000);
  expect(wrapped.issues.map((i) => i.path)).toEqual(["/0/measurements", "/0/measurements_delay"]);
});
it("does not resolve references interpreted by integer-only readers", () => {
  const p = schedule(
    fixture({
      measurements: "@s0",
      averages: "@s0",
      protocols_delay: "@s0",
      measurements_delay: "@s0",
      averages_delay: "@s0",
      do_once: "@s0",
    }),
  );
  expect(p.totalUs).toBe(10000);
  expect(p.issues.filter((i) => i.rule === "multispeq.field.integer")).toHaveLength(6);
  expect(schedule(fixture({ protocols: 0, averages: 0, protocol_repeats: -1 })).totalUs).toBe(
    60000,
  );
  expect(schedule(fixture({ averages: -1 })).partial).toBe(true);
  const ignored = schedule(fixture({ averages_delay_ms: 5 }));
  expect(ignored.totalUs).toBe(60000);
  expect(ignored.issues[0]?.suggestion).toBe("averages_delay");
  expect(schedule(fixture({ pulses_delay: [0] })).partial).toBe(false);
  expect(schedule(fixture({ pulses_delay: [1] })).partial).toBe(true);
});
it("recognizes thp aliases and flags missing analog arguments", () => {
  const p = schedule([{ environmental: [["thp"], ["thp2"], ["analog_read"]] }]);
  expect(p.issues.filter((i) => i.rule === "multispeq.sensor").map((i) => i.path)).toEqual([
    "/0/environmental/2",
  ]);
});

it("counts #l references and each programmed pre-illumination duration", () => {
  const plan = schedule([
    {
      v_arrays: [[1000, 2000]],
      set_repeats: "#l0",
      _protocol_set_: [{ ...probe, pre_illumination: [[3, 80, [10, 20]]] }],
    },
  ]);
  expect(plan).toMatchObject({
    totalUs: 90000,
    illuminationUs: 60000,
    pulseUs: 30000,
    partial: false,
  });
});

it("marks malformed blocks, missing pulses and runtime waits without losing known work", () => {
  const plan = schedule([
    {
      _protocol_set_: [
        null,
        { pulses: [], protocols_pre_delay: -1 },
        { pre_illumination: [3, 80, "dynamic"] },
        { ...probe, pulse_distance: [1000] },
      ],
    },
    {},
  ]);
  expect(plan.partial).toBe(true);
  expect(plan.totalUs).toBe(10000);
  expect(plan.issues.map((i) => i.rule)).toEqual(
    expect.arrayContaining([
      "multispeq.layout",
      "multispeq.field.missing",
      "multispeq.runtime",
      "multispeq.serial",
    ]),
  );
});
