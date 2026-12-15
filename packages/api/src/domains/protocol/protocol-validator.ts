import { z } from "zod";

import type { Schedule, Finding } from "@repo/multispeq-protocol/schedule";
import { schedule, pointer } from "@repo/multispeq-protocol/schedule";

const integer = z.number().int();
const positive = integer.positive();
const nonnegative = integer.nonnegative();
const integerOrString = z.union([integer, z.string()]);
const numberOrString = z.union([z.number(), z.string()]);
const pin = integer.refine((value) => value >= 0 && value <= 38, "Invalid pin number");
const pins = z.array(pin);
const channels = z.array(pins);
const intensities = z.array(integer.min(-1).max(4095));
const reference = z
  .string()
  .regex(
    /^(a_[a-z0-9_]+|light_intensity|auto_bright[0-9]*|auto_duration[0-9]*|p_light|@[a-z][0-9]+(:[0-9]+)?)$/,
  );
const pulseValues = z.array(z.union([positive, reference]));
const brightness = z.array(z.array(z.union([integer, reference])));

// Preserve the existing strict write contract. Firmware-specific checks in
// schedule() can warn even when this schema accepts a protocol.
const block = z
  .strictObject({
    label: z.string(),
    do_when: z.array(integer),
    number_samples: z.array(integer),
    require_firmware: numberOrString,
    protocol_id: numberOrString,
    averages: positive,
    averages_delay: nonnegative,
    averages_delay_ms: nonnegative,
    protocols: positive,
    protocols_delay: nonnegative,
    measurements: positive,
    measurements_delay: nonnegative,

    pulses: pulseValues,
    pulsesize: positive,
    pulsedistance: positive,
    pulse_distance: pulseValues,
    pulse_length: z.array(z.array(z.union([nonnegative, reference]))),
    act_background_light: pin,
    act1_lights: pins,
    act2_lights: pins,
    pulsed_lights: channels,
    nonpulsed_lights: channels,
    meas_lights: channels,
    act_intensities: intensities,
    cal_intensities: intensities,
    meas_intensities: intensities,
    pulsed_lights_brightness: brightness,
    nonpulsed_lights_brightness: brightness,
    detectors: channels,

    environmental: z.array(z.array(integerOrString).min(1)),
    spad: z.array(z.union([positive, z.array(integer)])),
    get_blank_cal: pins,
    get_ir_baseline: pins,
    get_offset: integer,
    autogain: z.array(z.tuple([pin, pin, integer.min(1).max(4), positive, positive])),
    pre_illumination: z.array(
      z.union([integer, reference, z.array(integer), z.array(z.string().regex(/^@s[0-9]+$/))]),
    ),

    tcs_to_act: integer.min(0).max(100),
    par_led_start_on_open: integer,
    par_led_start_on_close: integer,
    energy_save_timeout: positive,
    energy_min_wake_time: positive,
    do_once: integer,
    dw: z.array(integerOrString),
    protocol_repeats: integerOrString,
    protocol_until: integerOrString,
    recall: z.array(z.string()),
    indicator: z.array(integer),
    gs_air: integer,
    v_arrays: z.array(z.array(numberOrString)),
    protocols_pre_delay: integerOrString,
    set_light_intensity: integerOrString,
    pulses_delay: z.array(integer),
    set_air_flow: integer,
    bleed_correction: integer,
    set_repeats: integerOrString,
    protocol_averages: integer,
    check_battery: integer,
    led_persist: integer,
    open_close_start: integer,
    indicate_red: integer,
    indicate_green: integer,
    share: integer,
    set_led_delay: z.array(z.array(integer)),
    message: z.array(z.array(z.string())),
    e_time: integer,
    s_time: integer,
    reset_start_time: integer,
    hello: z.array(integer),
    inc_ri: integer,
    mlx: integer,
  })
  .partial();

const protocol = z.array(block.extend({ _protocol_set_: z.array(block).min(1).optional() }));

interface ProtocolCheck {
  plan?: Schedule;
  issues: (
    | Finding
    | { rule: "multispeq.schema"; path: string; message: string; severity: "warning" | "error" }
  )[];
  valid: boolean;
}

export function checkProtocol(code: unknown, family: string, strict = false): ProtocolCheck {
  if (family !== "multispeq") return { issues: [], valid: true };
  const plan = schedule(code);
  const schema = protocol.safeParse(code);
  const issues: ProtocolCheck["issues"] = [...plan.issues];
  for (const issue of schema.error?.issues.slice(0, 200) ?? []) {
    const base = issue.path.reduce<string>((path, key) => pointer(path, String(key)), "");
    const unknownKey = issue.code === "unrecognized_keys" ? issue.keys[0] : undefined;
    const path = unknownKey === undefined ? base : pointer(base, unknownKey);
    if (!strict && plan.issues.some((finding) => finding.path === path)) continue;
    const field = issue.path.filter((key) => typeof key === "string").pop();
    issues.push({
      path,
      rule: "multispeq.schema",
      severity: strict ? "error" : "warning",
      message:
        unknownKey !== undefined
          ? `Item: '${unknownKey}': Unrecognized`
          : field
            ? `Item '${field}': ${issue.message}`
            : issue.message,
    });
  }
  return { plan, issues, valid: !strict || schema.success };
}
