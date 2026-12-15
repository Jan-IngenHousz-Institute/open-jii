import { describe, it, expect } from "vitest";

import { checkProtocol } from "./protocol-validator.ts";

describe("checkProtocol", () => {
  it("recognizes clock resets and zero-valued elapsed time markers", () => {
    const code = [{ _protocol_set_: [{ s_time: 0 }, { e_time: 0 }, { reset_start_time: 1 }] }];
    const result = checkProtocol(code, "multispeq", true);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it.each([5, "@s0"])("accepts protocol_until %s while leaving the duration open", (value) => {
    const code = [{ v_arrays: [[5]], set_repeats: 1, _protocol_set_: [{ protocol_until: value }] }];
    const check = checkProtocol(code, "multispeq", true);
    expect(check.valid).toBe(true);
    expect(check.plan?.partial).toBe(true);
  });

  it.each([
    { label: "single" },
    { averages: 1, inc_ri: 1, environmental: [["light_intensity", 0]] },
    {
      averages: 5,
      averages_delay: 100,
      averages_delay_ms: 250,
      protocols: 2,
      protocols_delay: 10,
      measurements: 60,
      measurements_delay: 5,
    },
    {
      pulses: [150, 20, 50, 100],
      pulsesize: 10,
      pulsedistance: 1500,
      pulse_distance: [1000, 1500, 2000],
      pulse_length: [["a_d2"], [30, "a_d3"], ["a_b1"]],
    },
    {
      act_background_light: 20,
      act1_lights: [20, 20, 0, 15],
      act2_lights: [0, 15, 16],
      pulsed_lights: [[1], [2], [3, 8]],
      nonpulsed_lights: [[2], [0], [12]],
      meas_lights: [[12, 14], [15]],
      detectors: [[0, 38]],
    },
    {
      act_intensities: [-1, 0, 125, 750, 4095],
      cal_intensities: [4095, 0, 2000],
      meas_intensities: [2465, 3000, 4000],
      pulsed_lights_brightness: [["a_b2"], [400, "auto_bright3"]],
      nonpulsed_lights_brightness: [["light_intensity"], [8000], [0]],
    },
    {
      environmental: [
        ["light_intensity"],
        ["light_intensity", 0],
        ["temperature", 0],
        ["relative_humidity", 0],
        ["co2", 0],
        ["temperature_humidity_pressure"],
        ["temperature_humidity_pressure2"],
        ["contactless_temp"],
        ["compass_and_angle"],
        ["thickness"],
        ["analog_read", 5, 40],
        ["light_intensity_raw"],
        ["previous_light_intensity"],
      ],
    },
    {
      autogain: [
        [2, 1, 3, 12, 50000],
        [3, 8, 1, 80, 50000],
        [1, 34, 4, 100, 60000],
      ],
      pre_illumination: [2, "@s2", 300],
    },
    {
      tcs_to_act: 85,
      par_led_start_on_open: 2,
      par_led_start_on_close: 1,
      energy_save_timeout: 300000,
      energy_min_wake_time: 7000,
      do_once: -1,
      dw: [14, 0],
    },
    { spad: [1], get_blank_cal: [12, 20], get_ir_baseline: [15, 14], get_offset: 1 },
  ])("accepts legacy fields at either level in strict mode (%#)", (block) => {
    expect(checkProtocol([block, { _protocol_set_: [block] }], "multispeq", true).valid).toBe(true);
  });

  it.each([
    [{ act1_lights: [99] }, "act1_lights/0"],
    [{ detectors: [[-1]] }, "detectors/0/0"],
    [{ act_intensities: [4096] }, "act_intensities/0"],
    [{ meas_intensities: [-2] }, "meas_intensities/0"],
    [{ tcs_to_act: 101 }, "tcs_to_act"],
    [{ autogain: [[2, 1, 5, 10, 50000]] }, "autogain/0/2"],
    [{ pulses: ["@broken"] }, "pulses/0"],
    [{ averages: 0 }, "averages"],
    [{ _protocol_set_: [] }, "_protocol_set_"],
    [{ "bad/key~": 1 }, "bad~1key~0"],
  ] as const)("rejects an invalid %s only in strict MultispeQ mode", (block, field) => {
    const code = [block];
    const strict = checkProtocol(code, "multispeq", true);
    expect(strict.valid).toBe(false);
    expect(strict.issues).toContainEqual(
      expect.objectContaining({
        rule: "multispeq.schema",
        path: `/0/${field}`,
        severity: "error",
      }),
    );
    const advisory = checkProtocol(code, "multispeq");
    expect(advisory.valid).toBe(true);
    expect(advisory.issues.every((issue) => issue.severity === "warning")).toBe(true);
    expect(checkProtocol(code, "generic", true)).toMatchObject({ valid: true, issues: [] });
  });

  it("reports each invalid nested field at its own position", () => {
    const code = [
      { _protocol_set_: [{ averages: -1 }, { averages: 0, get_ir_baseline: [1, 99], typo: 5 }] },
    ];
    const { issues } = checkProtocol(code, "multispeq", true);
    const errors = issues.filter((issue) => issue.rule === "multispeq.schema");
    expect(errors.map((issue) => issue.path)).toEqual([
      "/0/_protocol_set_/0/averages",
      "/0/_protocol_set_/1/averages",
      "/0/_protocol_set_/1/get_ir_baseline/1",
      "/0/_protocol_set_/1/typo",
    ]);
    expect(errors[0].message).toContain("Too small");
    expect(errors[2].message).toContain("Invalid pin number");
    expect(errors[3].message).toContain("Unrecognized");
  });

  it("keeps firmware warnings advisory without duplicating schema warnings", () => {
    const code = [{ pulse_distnace: [1000] }];
    const { issues } = checkProtocol(code, "multispeq");
    expect(issues.filter((issue) => issue.path === "/0/pulse_distnace")).toMatchObject([
      { rule: "multispeq.field.unknown", severity: "warning", suggestion: "pulse_distance" },
    ]);
    const check = checkProtocol([{ pulsed_lights: [[11]] }], "multispeq", true);
    expect(check.valid).toBe(true);
    expect(check.issues).toContainEqual(
      expect.objectContaining({ rule: "multispeq.light.range", severity: "warning" }),
    );
  });

  it("accepts Photosynthesis RIDES protocol", () => {
    const ridesProtocol = [
      {
        _protocol_set_: [
          {
            label: "no_leaf_baseline",
            par_led_start_on_open: 2,
            energy_save_timeout: 300000,
            energy_min_wake_time: 7000,
            environmental: [
              ["light_intensity"],
              ["temperature_humidity_pressure"],
              ["contactless_temp"],
              ["compass_and_angle"],
            ],
            averages: 1,
          },
          {
            label: "DIRK_ECS",
            par_led_start_on_close: 2,
            protocols_delay: 10,
            autogain: [
              [2, 1, 3, 12, 50000],
              [3, 8, 1, 80, 50000],
            ],
            environmental: [["light_intensity"], ["thickness"]],
            averages: 1,
            pulse_distance: [1500, 1500, 1500, 1500, 1500],
            pulse_length: [["a_d2"], ["a_d2"], ["a_d2"], ["a_d2"], ["a_d2"]],
            nonpulsed_lights_brightness: [
              ["light_intensity"],
              ["light_intensity"],
              [0],
              ["light_intensity"],
              [0],
            ],
          },
        ],
      },
    ];
    expect(checkProtocol(ridesProtocol, "multispeq", true).valid).toBe(true);
  });

  it("accepts corrected UNZA PIRK DIRK LightPotential14 protocol", () => {
    const protocol = [
      {
        share: 1,
        v_arrays: [
          [100, 2, 100, 100, 100],
          [30, 50, 50, 50, 50, 100],
          [6000, 5000, 4000, 3000],
          ["p_light", 2500],
          [2000, 10000],
          [2000, 2000],
          [40, 320, 320, 320, 2, 320, 200, 200, 200, 200],
          [2000, 2000, 2000],
        ],
        set_repeats: "#l3",
        _protocol_set_: [
          { label: "start_time", e_time: 0 },
          { label: "capture_PAR", par_led_start_on_open: 2, averages: 1, do_once: 1 },
          { label: "Missing", par_led_start_on_close: 2, do_once: 1 },
          {
            label: "env",
            environmental: [
              ["light_intensity"],
              ["temperature_humidity_pressure"],
              ["temperature_humidity_pressure2"],
              ["contactless_temp"],
              ["compass_and_angle"],
            ],
            do_once: 1,
          },
          {
            label: "autogain",
            autogain: [
              [0, 3, 1, 10, 1200],
              [1, 10, 1, 20, 50000],
              [2, 1, 3, 20, 50000],
            ],
            do_once: 1,
          },
          {
            label: "PIRK",
            pre_illumination: [2, "@s3", "@s4"],
            pulses: ["@n0:0", "@n0:1", "@n0:2", "@n0:3", "@n0:4"],
            pulsed_lights: [[1], [1], [1], [1], [1]],
            pulse_distance: [1000, 1000, 1000, 1000, 1000],
            pulsed_lights_brightness: [["a_b2"], ["a_b2"], ["a_b2"], ["a_b2"], ["a_b2"]],
            pulse_length: [["a_d2"], ["a_d2"], ["a_d2"], ["a_d2"], ["a_d2"]],
            detectors: [[3], [3], [3], [3], [3]],
            nonpulsed_lights: [
              [2, 4],
              [2, 4],
              [2, 4],
              [2, 4],
              [2, 4],
            ],
            nonpulsed_lights_brightness: [
              ["@s3", 0],
              ["@s3", "@s7"],
              ["@s3", 0],
              [0, 0],
              ["@s3", 0],
            ],
            averages: 1,
            protocol_repeats: 1,
          },
          {
            label: "PAM-ABS",
            pre_illumination: [2, "@s3", "@s5"],
            pulses: ["@n1:0", "@n1:1", "@n1:2", "@n1:3", "@n1:4", "@n1:5"],
            nonpulsed_lights: [[2], [2], [2], [2], [2], [2]],
            nonpulsed_lights_brightness: [
              ["@s3"],
              ["@n2:0"],
              ["@n2:1"],
              ["@n2:2"],
              ["@n2:3"],
              ["@s3"],
            ],
            pulse_distance: [1000, 1000, 1000, 1000, 1000, 1000],
            pulsed_lights_brightness: [
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
            ],
            pulse_length: [
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
            ],
            detectors: [
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
            ],
            pulsed_lights: [
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
            ],
            averages: 1,
            protocol_repeats: 1,
          },
          {
            label: "PAM-ABS-FR",
            pulses: [
              "@n6:0",
              "@n6:1",
              "@n6:2",
              "@n6:3",
              "@n6:4",
              "@n6:5",
              "@n6:6",
              "@n6:7",
              "@n6:8",
              "@n6:9",
            ],
            nonpulsed_lights: [
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
              [2, 9],
            ],
            nonpulsed_lights_brightness: [
              ["@s3", 0],
              [0, 200],
              [0, 400],
              [0, 800],
              [2500, 800],
              [0, 200],
              [0, 1600],
              [0, 0],
              [5000, 500],
              [0, 0],
            ],
            pulse_distance: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
            pulsed_lights_brightness: [
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
              ["a_b0", "a_b1"],
            ],
            pulse_length: [
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
              ["a_d0", "a_d1"],
            ],
            detectors: [
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
              [1, 1],
            ],
            pulsed_lights: [
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
              [3, 10],
            ],
            averages: 1,
            protocol_repeats: 1,
            do_once: -1,
          },
          { label: "SPAD", spad: [1], averages: 1, dw: [14, 0], do_once: -1 },
          { label: "end_time", e_time: 0 },
          { label: "measuring_light", hello: [1] },
          { label: "print_memory", recall: ["settings"] },
        ],
      },
    ];
    expect(checkProtocol(protocol, "multispeq", true).valid).toBe(true);
  });
});
