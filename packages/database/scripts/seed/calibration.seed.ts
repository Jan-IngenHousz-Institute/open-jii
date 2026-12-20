import { and } from "drizzle-orm";

import { zCreateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { db } from "../../src/postgres/database.ts";
import {
  calibrationDefinitions,
  calibrationRuns,
  deviceCalibrations,
} from "../../src/postgres/schema.ts";
import type { SeedDevice, SeedUser } from "./types.ts";

/** The bench procedures as definitions, plus the one run a real sensor actually produced. */
export async function seedCalibrations(
  user: SeedUser,
  personalOrganizationId: string,
  createdDevices: SeedDevice[],
) {
  const d = createdDevices;
  // 11. Calibration: the two MiniPAR bench procedures as definitions, plus the
  // result the manual one produced on a real sensor, approved and written, so
  // the run history, the active calibration and the write report each have a
  // real row behind them before any device is plugged in.
  const miniparParFitScript = (orderedByStimulus: boolean) => `import math

from qc import assess_linear_fit

# Map the sensor's uncalibrated PAR onto the reference, y = slope * x + intercept,
# the straight line the bench procedure fits with numpy.polyfit(x, y, 1).
points = inputs["par_sweep"]
fit = assess_linear_fit(
    points["par_raw"],
    points["par_ref"],
${orderedByStimulus ? '    points["stimulus"],\n' : ""}    slope_min=0.1,
    slope_max=10.0,
    intercept_min=-100.0,
    intercept_max=100.0,
)

# The pairs the line was drawn through, so the reviewer sees the fit rather than a
# guess made from the column order.
fit["chart"] = {
    "x": "par_raw",
    "y": "par_ref",
    "points": [[x, y] for x, y in zip(points["par_raw"], points["par_ref"])],
}

# A failed gate rejects the block and keeps its record, as the bench tool keeps the
# existing gain; the thresholds are the platform's until the scientist supplies real ones.
fitted = math.isfinite(fit["slope"]) and math.isfinite(fit["intercept"])
if fitted and fit["passed"]:
    block = {
        "status": "computed",
        "coefficients": {"slope": fit["slope"], "intercept": fit["intercept"]},
        "quality": fit,
    }
else:
    block = {"status": "rejected", "reason": "; ".join(fit["reasons"]), "quality": fit}
submit({"par": block})
`;

  const miniparOutputSchema = {
    blocks: { par: { slope: { type: "number" }, intercept: { type: "number" } } },
  };

  const miniparSpectralFitScript = `import math

from qc import assess_multilinear_fit

# The console prints the raw spectrum as "<model>,ch0,...,chN". The first ten channels
# feed a least-squares fit, y = sum(coefficient[i] * channel[i]) + intercept, which is
# what the bench procedure does before uploading the channel coefficients.
CHANNELS = 10


def channel_counts(line):
    parts = [part.strip() for part in str(line).split(",") if part.strip()]
    if parts and not parts[0][0].isdigit():
        parts = parts[1:]
    return [float(part) for part in parts[:CHANNELS]]


points = inputs["spec_sweep"]
fit = assess_multilinear_fit(
    [channel_counts(line) for line in points["spec"]],
    points["par_ref"],
    list(points["stimulus"]),
    intercept_min=-100.0,
    intercept_max=100.0,
)

# A failed gate rejects the block and keeps its record, as the bench tool keeps the
# existing gain; the thresholds are the platform's until the scientist supplies real ones.
fitted = all(math.isfinite(value) for value in fit["coefficients"]) and math.isfinite(
    fit["intercept"]
)
settings = {reading for reading in points["settings"]}
if len(settings) != 1:
    raise ValueError(f"the sweep ran at more than one spectrometer setting: {sorted(settings)}")

if fitted and fit["passed"]:
    # par = par_raw * slope + intercept, and par_raw is the channel sum. Leaving the
    # previous line in place would scale this fit by it, so the line is set here too.
    submit(
        {
            "spec": {
                "status": "computed",
                "coefficients": {"channel_coefficients": fit["coefficients"]},
                "quality": fit,
            },
            "par": {
                "status": "computed",
                "coefficients": {"slope": 1.0, "intercept": fit["intercept"]},
                "quality": {"passed": True, "reasons": [], "settings": settings.pop()},
            },
        }
    )
else:
    rejected = {"status": "rejected", "reason": "; ".join(fit["reasons"]), "quality": fit}
    submit({"spec": rejected, "par": rejected})
`;

  /**
   * The eleven filters the bench's own readings were taken through. Ten channel
   * coefficients and an intercept are fitted from them, which eleven distinct spectra
   * cannot determine: the fit is rejected for conditioning, and sampling each filter at
   * more light levels does not help, because brightness moves along a spectrum rather
   * than adding a new one. What would help is more distinct sources, which is a question
   * about the optics on the bench.
   */
  const spectralFilters = [
    "no filter",
    "filter e002",
    "filter e003",
    "filter e004",
    "filter e007",
    "filter e008",
    "filter e009",
    "filter e010",
    "filter e013",
    "filter e015",
    "filter e017",
  ];

  const spectralSweepPoints = [...spectralFilters, "the dark cap"];

  const miniparSpectralOutputSchema = {
    blocks: {
      spec: { channel_coefficients: { type: "number_array", length: 10 } },
      par: { slope: { type: "number" }, intercept: { type: "number" } },
    },
  };

  const ambitFactoryScript = `import json
import math

from qc import assess_origin_fit

# PAR on firmware 1.2.0 and later is par = slope * par_tier2 + intercept, where par_tier2 is
# the firmware's weighted sum of its ten offset-corrected channels. The pair is fitted the
# way the Ambit Calibratron fits it (calibrate_tier3, assess_affine_fit in spec_cal.py).
MIN_POINTS = 4
MIN_R2 = 0.995
MAX_NRMSE = 0.03
MAX_FULL_SCALE_RESIDUAL = 0.06
MAX_MONOTONIC_REVERSAL = 0.02
SLOPE_MAX = 100.0
INTERCEPT_ABS_MAX = 500.0

# The low byte of cmd 35's flags: conditions that make a point unusable.
FLAG_CONDITIONS = {
    0: "a channel at digital full scale",
    1: "a channel clipped at its dark offset",
    2: "analog saturation",
    3: "an acquisition fault",
}

# The firmware's own arithmetic, recomputed from the raw counts and get_spec_cal, as
# verify_firmware_math does: f32 on the device against f64 here.
SPEC_TICK_MS = 2.78e-3
HIGH_GAIN_FROM_CHANNEL = 4
MATH_RTOL = 2e-3
MATH_ATOL = 1e-4


SPEC_CAL_VECTORS = ("spec_offset", "spec_sens", "par_weight")
SPEC_CAL_SCALARS = ("par_slope", "par_intercept")


# Keyed on the labels get_spec_cal prints, so a log line in the reply cannot shift a vector.
def spec_cal_values(reply):
    printed = {}
    for line in str(reply).splitlines():
        label, _, body = line.partition(":")
        if label.strip() in SPEC_CAL_VECTORS + SPEC_CAL_SCALARS:
            printed[label.strip()] = [float(field) for field in body.split(",")]
    values = {label: printed[label] for label in SPEC_CAL_VECTORS}
    values.update({label: printed[label][0] for label in SPEC_CAL_SCALARS})
    return values


def recompute(reading, cal):
    exposure = (reading["atime"] + 1) * (reading["astep"] + 1)
    tint_ms = exposure * SPEC_TICK_MS
    full_scale = min(0xFFFF, exposure)
    s, chan, clip_mask, sat_mask = [], [], 0, 0
    for i, count in enumerate(reading["raw"]):
        ordinal = reading["gain_low"] if i < HIGH_GAIN_FROM_CHANNEL else reading["gain_high"]
        si = count / (0.5 * 2**ordinal * tint_ms) - cal["spec_offset"][i]
        if si <= 0.0:
            si = 0.0
            clip_mask |= 1 << i
        s.append(si)
        chan.append(si * cal["spec_sens"][i])
        if count >= full_scale:
            sat_mask |= 1 << i
    t2 = math.fsum(w * si for w, si in zip(cal["par_weight"], s))
    return {
        "chan": chan,
        "par_tier2": t2,
        "par": cal["par_slope"] * t2 + cal["par_intercept"],
        "clip_mask": clip_mask,
        "sat_mask": sat_mask,
    }


def firmware_math_mismatches(reading, cal):
    host = recompute(reading, cal)

    def close(device, computed):
        return math.isclose(device, computed, rel_tol=MATH_RTOL, abs_tol=MATH_ATOL)

    mismatches = [
        f"chan[{i}]: device {device:.6g}, recomputed {computed:.6g}"
        for i, (device, computed) in enumerate(zip(reading["chan"], host["chan"]))
        if not close(device, computed)
    ]
    for field in ("par_tier2", "par"):
        if not close(reading[field], host[field]):
            mismatches.append(f"{field}: device {reading[field]:.6g}, recomputed {host[field]:.6g}")
    for field in ("clip_mask", "sat_mask"):
        if reading[field] != host[field]:
            mismatches.append(f"{field}: device {reading[field]:#05x}, recomputed {host[field]:#05x}")
    return mismatches


def unusable_because(reading):
    reasons = [text for bit, text in FLAG_CONDITIONS.items() if reading["flags"] & (1 << bit)]
    if reading["sat_mask"]:
        reasons.append(f"sat_mask {reading['sat_mask']:#05x}")
    if reading["clip_mask"]:
        reasons.append(f"clip_mask {reading['clip_mask']:#05x}")
    return reasons


def assess_affine_fit(x, y, drive):
    reasons = []
    if len(x) < MIN_POINTS:
        reasons.append(f"at least {MIN_POINTS} usable sweep points are required, got {len(x)}")
    finite = all(math.isfinite(value) for value in x + y + drive)
    if not finite:
        reasons.append("all sweep values must be finite")
    if any(value < 0 for value in y):
        reasons.append("reference PAR must be non-negative")

    x_span = max(x) - min(x) if finite and x else 0.0
    y_span = max(y) - min(y) if finite and y else 0.0
    if x_span <= 0 or y_span <= 0:
        reasons.append("the sweep must span a non-zero device and reference range")

    if finite and len(x) >= 2:
        order = sorted(range(len(drive)), key=drive.__getitem__)
        ordered_x = [x[i] for i in order]
        ordered_y = [y[i] for i in order]
        if any(b - a < -MAX_MONOTONIC_REVERSAL * x_span for a, b in zip(ordered_x, ordered_x[1:])):
            reasons.append("par_tier2 does not rise with the lamp current")
        if any(b - a < -MAX_MONOTONIC_REVERSAL * y_span for a, b in zip(ordered_y, ordered_y[1:])):
            reasons.append("the reference PAR does not rise with the lamp current")

    n = len(x)
    slope = intercept = r2 = math.nan
    nrmse = max_residual_fraction = math.inf
    residual = []
    if finite and n >= 2 and x_span > 0:
        x_mean, y_mean = sum(x) / n, sum(y) / n
        sxx = sum((value - x_mean) ** 2 for value in x)
        sxy = sum((a - x_mean) * (b - y_mean) for a, b in zip(x, y))
        slope = sxy / sxx
        intercept = y_mean - slope * x_mean
        residual = [b - (slope * a + intercept) for a, b in zip(x, y)]
        ss_res = math.fsum(value * value for value in residual)
        ss_tot = math.fsum((value - y_mean) ** 2 for value in y)
        r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else math.nan
        if y_span > 0:
            nrmse = math.sqrt(ss_res / n) / y_span
            max_residual_fraction = max(abs(value) for value in residual) / y_span

    if not (math.isfinite(slope) and 0.0 < slope <= SLOPE_MAX):
        reasons.append(f"the slope must be within (0, {SLOPE_MAX:g}], got {slope:.6g}")
    if not (math.isfinite(intercept) and abs(intercept) <= INTERCEPT_ABS_MAX):
        reasons.append(f"the intercept must be within ±{INTERCEPT_ABS_MAX:g}, got {intercept:.6g}")
    if not (math.isfinite(r2) and r2 >= MIN_R2):
        reasons.append(f"R-squared must be at least {MIN_R2}, got {r2:.6f}")
    if not (math.isfinite(nrmse) and nrmse <= MAX_NRMSE):
        reasons.append(f"the normalised RMSE must be at most {MAX_NRMSE}, got {nrmse:.4f}")
    if not (math.isfinite(max_residual_fraction) and max_residual_fraction <= MAX_FULL_SCALE_RESIDUAL):
        reasons.append(
            f"the largest residual must be at most {MAX_FULL_SCALE_RESIDUAL} of the reference span, "
            f"got {max_residual_fraction:.4f}"
        )

    return {
        "passed": not reasons,
        "reasons": reasons,
        "fit": "affine",
        "slope": slope,
        "intercept": intercept,
        "r2": r2,
        "nrmse": nrmse,
        "max_residual_fraction": max_residual_fraction,
        "residual": residual,
        "points": n,
        "thresholds": {
            "min_points": MIN_POINTS,
            "min_r2": MIN_R2,
            "max_nrmse": MAX_NRMSE,
            "max_full_scale_residual": MAX_FULL_SCALE_RESIDUAL,
            "max_monotonic_reversal": MAX_MONOTONIC_REVERSAL,
            "slope_max": SLOPE_MAX,
            "intercept_abs_max": INTERCEPT_ABS_MAX,
        },
    }


def adpd_evidence(stimulus, currents_reply, trace_reply):
    trace = json.loads(str(trace_reply)) if str(trace_reply).startswith("{") else {}
    return {
        "stimulus": stimulus,
        "pulse_leds_off": "Currents set" in str(currents_reply),
        "means": {
            tag: sum(counts) / len(counts)
            for tag, counts in trace.items()
            if isinstance(counts, list) and counts
        },
    }


cal = spec_cal_values(inputs["spec_cal"]["spec_cal"][0])
par_points = inputs["par_sweep"]
stimulus = [float(value) for value in par_points["stimulus"]]
references = [float(value) for value in par_points["par_ref"]]
readings = [json.loads(str(reply)) for reply in par_points["spec_raw"]]

usable = [
    (drive, reading["par_tier2"], reference)
    for drive, reading, reference in zip(stimulus, readings, references)
    if not unusable_because(reading)
]
par_fit = assess_affine_fit(
    [point[1] for point in usable],
    [point[2] for point in usable],
    [point[0] for point in usable],
)
par_fit["dropped"] = [
    {"stimulus": drive, "because": unusable_because(reading)}
    for drive, reading in zip(stimulus, readings)
    if unusable_because(reading)
]

# A fit taken on firmware whose sums the platform cannot reproduce would write its error in.
math_mismatches = [
    f"at {drive:g} A, {mismatch}"
    for drive, reading in zip(stimulus, readings)
    for mismatch in firmware_math_mismatches(reading, cal)
]
par_fit["firmware_math"] = {"passed": not math_mismatches, "mismatches": math_mismatches}
if math_mismatches:
    par_fit["passed"] = False
    par_fit["reasons"] = par_fit["reasons"] + [
        "the firmware's par_tier2 does not match its own raw counts and get_spec_cal"
    ]

# Recorded beside the fit for later analysis; nothing is fitted from the photodiodes.
par_fit["adpd"] = [
    adpd_evidence(drive, currents, trace)
    for drive, currents, trace in zip(stimulus, par_points["pulse_leds"], par_points["adpd"])
]
par_fit["chart"] = {
    "x": "par_tier2",
    "y": "par_ref",
    "points": [[point[1], point[2]] for point in usable],
}

# The actinic curve is fitted the other way round: the reference reads the light the
# LED made, and the coefficient turns that light back into the setting behind it.
led_points = inputs["led_sweep"]
led_fit = assess_origin_fit(
    led_points["emit_ref"],
    led_points["stimulus"],
    led_points["stimulus"],
    coefficient_min=0.01,
    coefficient_max=1.0,
)
led_fit["chart"] = {
    "x": "emit_ref",
    "y": "stimulus",
    "points": [[x, y] for x, y in zip(led_points["emit_ref"], led_points["stimulus"])],
}

# The device takes an actinic gain strictly above 0.01 where the fit's gate is inclusive,
# so a coefficient on that edge is flagged: approved, it would be refused at the write.
ACTINIC_MIN_EXCLUSIVE = 0.01
if math.isfinite(led_fit["coefficient"]) and led_fit["coefficient"] <= ACTINIC_MIN_EXCLUSIVE:
    led_fit["passed"] = False
    led_fit["reasons"] = led_fit["reasons"] + [
        f"the device refuses an actinic coefficient at or below {ACTINIC_MIN_EXCLUSIVE}"
    ]

CHANNEL_0_DARK_MAX = 400
channels = [int(value) for value in inputs["adpd_baseline"]["channels"][0]]
is_dark = channels[0] <= CHANNEL_0_DARK_MAX


def gain_block(fit, name):
    if math.isfinite(fit["coefficient"]) and fit["passed"]:
        return {
            "status": "computed",
            "coefficients": {name: fit["coefficient"]},
            "quality": fit,
        }
    return {"status": "rejected", "reason": "; ".join(fit["reasons"]), "quality": fit}


par_block = (
    {
        "status": "computed",
        "coefficients": {"slope": par_fit["slope"], "intercept": par_fit["intercept"]},
        "quality": par_fit,
    }
    if par_fit["passed"]
    else {"status": "rejected", "reason": "; ".join(par_fit["reasons"]), "quality": par_fit}
)


# A baseline that never went dark is rejected with its record kept, as the bench tool
# keeps the existing one; the firmware refuses such a vector at the write in any case.
baseline_quality = {
    "passed": is_dark,
    "reasons": [] if is_dark else ["the first channel is too bright for a dark baseline"],
    "channel_0": channels[0],
    "thresholds": {"channel_0_max": CHANNEL_0_DARK_MAX},
}
baseline_block = (
    {"status": "computed", "coefficients": {"channels": channels}, "quality": baseline_quality}
    if is_dark
    else {
        "status": "rejected",
        "reason": "; ".join(baseline_quality["reasons"]),
        "quality": baseline_quality,
    }
)

submit(
    {
        "par": par_block,
        "led": gain_block(led_fit, "act"),
        "baseline": baseline_block,
    }
)
`;

  const ambitOutputSchema = {
    blocks: {
      par: {
        slope: { type: "number", min: 0, max: 100 },
        intercept: { type: "number", min: -500, max: 500 },
      },
      led: { act: { type: "number", min: 0.01, max: 1 } },
      baseline: { channels: { type: "integer_array", length: 6, min: 0, max: 16777215 } },
    },
  };

  // Which spectrometer channel sees each LED best, and where its usable range starts.
  const multispeqLedChannels = [
    { led: 1, channel: 3, from: 100 },
    { led: 2, channel: 9, from: 100 },
    { led: 3, channel: 7, from: 100 },
    { led: 4, channel: 1, from: 100 },
    { led: 5, channel: 5, from: 300 },
  ];

  const ledBrightnessSteps = (from: number) =>
    Array.from({ length: 10 }, (_, index) => Math.round(from + ((800 - from) * index) / 9));

  const multispeqLedScript = `import math

from qc import assess_linear_fit

# One straight line per LED: counts rise with the setting its driver is given.
blocks = {}
for led in [${multispeqLedChannels.map(({ led }) => led).join(", ")}]:
    points = inputs[f"led_{led}"]
    fit = assess_linear_fit(
        points["stimulus"],
        points["counts"],
        points["stimulus"],
        slope_min=0.0001,
        slope_max=1000.0,
        intercept_min=-100000.0,
        intercept_max=100000.0,
    )
    fit["chart"] = {
        "x": "stimulus",
        "y": "counts",
        "points": [[x, y] for x, y in zip(points["stimulus"], points["counts"])],
    }
    fitted = math.isfinite(fit["slope"]) and math.isfinite(fit["intercept"])
    if fitted and fit["passed"]:
        blocks[f"led{led}"] = {
            "status": "computed",
            "coefficients": {"slope": fit["slope"], "intercept": fit["intercept"]},
            "quality": fit,
        }
    else:
        blocks[f"led{led}"] = {
            "status": "rejected",
            "reason": "; ".join(fit["reasons"]),
            "quality": fit,
        }

submit(blocks)
`;

  const multispeqLedOutputSchema = {
    blocks: Object.fromEntries(
      multispeqLedChannels.map(({ led }) => [
        `led${led}`,
        { slope: { type: "number" }, intercept: { type: "number" } },
      ]),
    ),
  };

  const calibrationDefinitionSeeds = [
    {
      family: "minipar",
      name: "[Seed] MiniPAR PAR calibration, manual bench",
      description:
        "Three points against a reference PAR sensor: two light levels and darkness. The operator sets the light and types the reference reading; the fit maps uncalibrated PAR onto the reference.",
      captureProcedure: {
        instruments: [{ role: "dut" }],
        steps: [
          {
            kind: "operator",
            prompt:
              "Place the MiniPAR next to the reference PAR sensor so both see the same light.",
          },
          {
            kind: "sweep",
            series: "par_sweep",
            stimulus: {
              operator: "Set up {value}, then wait for both readings to settle before continuing.",
              values: ["a first light level", "a second light level", "darkness"],
            },
            settleMs: 1000,
            // The reference is typed first, so the device is read when the operator records it
            // rather than the moment they confirm the setup.
            read: [
              {
                operator: "Enter the PAR value shown by the reference sensor",
                as: "par_ref",
                type: "number",
              },
              { instrument: "dut", command: "par_raw", as: "par_raw" },
            ],
          },
        ],
        // The bench procedure re-reads calibrated PAR beside the reference once the write is in.
        verify: [
          {
            kind: "read",
            series: "par_check",
            prompt: "Keep both sensors in the same light for the check reading.",
            read: [
              {
                operator: "Enter the PAR value shown by the reference sensor",
                as: "par_ref",
                type: "number",
              },
              { instrument: "dut", command: "par", as: "par" },
            ],
          },
        ],
      },
      script: miniparParFitScript(false),
      outputSchema: miniparOutputSchema,
    },
    {
      family: "minipar",
      name: "[Seed] MiniPAR PAR calibration, automated bench",
      description:
        "A DC supply steps the lamp through six currents while a MicroPython photodiode supplies the reference. The same fit as the manual bench, with the sweep ordered by lamp current.",
      captureProcedure: {
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" },
          { role: "par_ref", handshake: "raw REPL", model: "micropython-par-reference" },
        ],
        steps: [
          {
            kind: "operator",
            prompt: "Aim the lamp at the MiniPAR and the reference photodiode.",
          },
          { kind: "set", instrument: "lamp", set: "current_a", value: 0 },
          { kind: "set", instrument: "lamp", set: "voltage_v", value: 25 },
          {
            kind: "sweep",
            series: "par_sweep",
            stimulus: {
              instrument: "lamp",
              set: "current_a",
              values: [0.2, 0.4, 0.8, 1.0, 1.6, 0],
            },
            settleMs: 1000,
            read: [
              { instrument: "dut", command: "par_raw", as: "par_raw" },
              { instrument: "par_ref", command: "par", as: "par_ref" },
            ],
          },
        ],
        // The bench procedure checks one lamp current after the write, then rests the lamp.
        verify: [
          { kind: "set", instrument: "lamp", set: "current_a", value: 0.8 },
          { kind: "settle", ms: 1000 },
          {
            kind: "read",
            series: "par_check",
            read: [
              { instrument: "dut", command: "par", as: "par" },
              { instrument: "par_ref", command: "par", as: "par_ref" },
            ],
          },
          { kind: "set", instrument: "lamp", set: "current_a", value: 0 },
        ],
      },
      script: miniparParFitScript(true),
      outputSchema: miniparOutputSchema,
    },
    {
      family: "minipar",
      name: "[Seed] MiniPAR spectral PAR calibration, manual bench",
      description:
        "Optical filters change the spectrum in front of the MiniPAR and a reference PAR sensor. A least-squares fit maps the ten raw spectral channels onto the reference; the ten channel coefficients are written to the device and the fitted intercept is kept on the run.",
      captureProcedure: {
        instruments: [{ role: "dut" }],
        steps: [
          {
            kind: "operator",
            prompt:
              "Place the MiniPAR next to the reference PAR sensor so both see the same light through the same filter.",
          },
          {
            kind: "sweep",
            series: "spec_sweep",
            stimulus: {
              operator:
                "Cover both sensors with {value}, then wait for the readings to settle before continuing.",
              values: spectralSweepPoints,
            },
            settleMs: 1000,
            read: [
              {
                operator: "Enter the PAR value shown by the reference sensor",
                as: "par_ref",
                type: "number",
              },
              // Basic counts, which is what the firmware multiplies its stored coefficients
              // by. Fitting the raw counts instead scales every later reading by the
              // gain and integration time the sweep happened to run at.
              { instrument: "dut", command: "spec", as: "spec" },
              // The coefficients are only valid at the gain and integration time they were
              // derived at, so every point carries the settings it was taken at.
              { instrument: "dut", command: "status", as: "settings" },
            ],
          },
        ],
        // Three of the filters again, reading the spectral PAR the device now computes.
        verify: [
          {
            kind: "sweep",
            series: "spec_check",
            stimulus: {
              operator:
                "Cover both sensors with {value}, then wait for the readings to settle before continuing.",
              values: ["no filter", "filter e004", "the dark cap"],
            },
            settleMs: 1000,
            read: [
              {
                operator: "Enter the PAR value shown by the reference sensor",
                as: "par_ref",
                type: "number",
              },
              { instrument: "dut", command: "spec", as: "spec" },
            ],
          },
        ],
      },
      script: miniparSpectralFitScript,
      outputSchema: miniparSpectralOutputSchema,
    },
    {
      family: "ambit",
      name: "[Seed] Ambit factory calibration",
      // The first release that computes PAR from a slope and intercept and takes them over
      // set_par_slope and set_par_icept. An older unit keeps the PAR gain, which this does not fit.
      minFirmwareVersion: "1.2.0",
      description:
        "The factory bench in one procedure: a lamp sweep against a PAR reference fits the sensor's PAR slope and intercept against its tier-2 PAR, an actinic sweep against a second reference fits its LED gain, and a covered sensor measures the dark baseline of its six detector channels.",
      captureProcedure: {
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" },
          { role: "par_ref", handshake: "Par_REF", model: "minipar-reference" },
          { role: "emit_ref", handshake: "Emit_LED", model: "minipar-reference" },
        ],
        steps: [
          // The bench names the unit first, as the Calibratron does, but from the device's
          // record rather than from what the operator types.
          {
            kind: "read",
            series: "unit_name",
            read: [{ instrument: "dut", command: "set_name,{device.name}", as: "name" }],
          },
          {
            kind: "operator",
            prompt:
              "Aim the lamp at the sensor and the PAR reference, and place the emission reference over the sensor's own LED.",
          },
          // The vectors the unit sums its tier-2 PAR with, so the fit can redo that sum.
          {
            kind: "read",
            series: "spec_cal",
            read: [{ instrument: "dut", command: "get_spec_cal", as: "spec_cal" }],
          },
          { kind: "set", instrument: "lamp", set: "current_a", value: 0 },
          { kind: "set", instrument: "lamp", set: "voltage_v", value: 25 },
          {
            kind: "sweep",
            series: "par_sweep",
            stimulus: {
              instrument: "lamp",
              set: "current_a",
              values: [0.4, 0.8, 2.4, 3.0, 4.0, 6.6, 0],
            },
            settleMs: 1000,
            // Reference first and the spectral read straight after, so both see the same lamp.
            // The ADPD trace comes last: zeroing the pulse LEDs changes what the sensor sees.
            read: [
              { instrument: "par_ref", command: "par", as: "par_ref" },
              { instrument: "dut", command: "get_spec_raw", as: "spec_raw" },
              { instrument: "dut", command: "set_currents,0,0,0,", as: "pulse_leds" },
              { instrument: "dut", command: "arrun2,1,0,2,0,0,5,0,10,0,1,\n,", as: "adpd" },
            ],
          },
          {
            kind: "sweep",
            series: "led_sweep",
            stimulus: {
              instrument: "dut",
              set: "led_setting",
              values: [10, 20, 60, 90, 150, 250, 0],
            },
            settleMs: 400,
            read: [{ instrument: "emit_ref", command: "par", as: "emit_ref" }],
          },
          {
            kind: "operator",
            prompt: "Cover the sensor so no light reaches it, then type DARK to measure it.",
            confirm: "DARK",
          },
          {
            kind: "read",
            series: "adpd_baseline",
            // The measurement runs on the device and answers only when it is done.
            read: [{ instrument: "dut", command: "baseline,0", as: "channels", timeoutMs: 25000 }],
          },
        ],
        // The PAR the unit now reports beside the reference at three lamp currents, then the
        // lamp off. Only cmd 35 reports PAR through the slope and intercept; `PAR` keeps the gain.
        verify: [
          {
            kind: "sweep",
            series: "par_check",
            stimulus: { instrument: "lamp", set: "current_a", values: [0.8, 3.0, 6.6] },
            settleMs: 1000,
            read: [
              { instrument: "par_ref", command: "par", as: "par_ref" },
              { instrument: "dut", command: "get_spec_raw", as: "spec_raw" },
            ],
          },
          { kind: "set", instrument: "lamp", set: "current_a", value: 0 },
        ],
      },
      script: ambitFactoryScript,
      outputSchema: ambitOutputSchema,
    },
    {
      family: "multispeq",
      name: "[Seed] MultispeQ LED calibration, tool board",
      description:
        "Each of the first five LEDs is stepped through ten settings while a spectrometer board reads the channel that sees it best. One line per LED relates the setting to the light it produces.",
      captureProcedure: {
        instruments: [
          { role: "dut" },
          { role: "calitool", handshake: "CaliTool", model: "calitool-spectral-board" },
        ],
        steps: [
          {
            kind: "operator",
            prompt:
              "Seat the sensor on the tool board so its LEDs shine into the spectrometer window, and shield the pair from room light.",
          },
          // The board lights its own LED at power-up and only a zero clears it, and its
          // integration step survives a port close, so both are set rather than assumed.
          { kind: "set", instrument: "calitool", set: "led_ma", value: 0 },
          { kind: "set", instrument: "calitool", set: "gain", value: 1 },
          { kind: "set", instrument: "calitool", set: "atime", value: 200 },
          { kind: "set", instrument: "calitool", set: "astep", value: 200 },
          ...multispeqLedChannels.flatMap(({ led, channel, from }) => [
            {
              kind: "sweep",
              series: `led_${led}`,
              stimulus: {
                instrument: "dut",
                set: `led_${led}`,
                values: ledBrightnessSteps(from),
              },
              settleMs: 100,
              read: [{ instrument: "calitool", command: `channel_${channel}`, as: "counts" }],
            },
            // Dark again before the next LED, so one lit LED never colours another's line.
            { kind: "set", instrument: "dut", set: `led_${led}`, value: 0 },
          ]),
        ],
      },
      script: multispeqLedScript,
      outputSchema: multispeqLedOutputSchema,
    },
  ];

  // Parsed through the contract so a seeded definition is exactly what the API would accept.
  const createdDefinitions = await db
    .insert(calibrationDefinitions)
    .values(
      calibrationDefinitionSeeds.map((seed) => ({
        ...zCreateCalibrationDefinitionBody.parse(seed),
        organizationId: personalOrganizationId,
        createdBy: user.id,
      })),
    )
    .returning();
  console.log(`  Created ${createdDefinitions.length} calibration definitions`);

  // The manual bench's real outcome on a MiniPAR: firmware 1.03 answered
  // "MiniPAR,1.1,1.03", the fit came out at slope 0.96 and intercept -1.08,
  // and the device echoed both values back when they were written.
  const benchCoefficients = { slope: 0.96, intercept: -1.08 };
  const benchTime = new Date();
  const [benchRun] = await db
    .insert(calibrationRuns)
    .values({
      definitionId: createdDefinitions[0].id,
      deviceId: d[4].id,
      requestedBy: user.id,
      inputSource: "external_bench",
      status: "approved",
      blocks: { par: { status: "computed", coefficients: benchCoefficients } },
      preInfo: { helloReply: "MiniPAR,1.1,1.03", deviceName: "miniPAR" },
      firmwareVersion: "1.03",
      reviewedBy: user.id,
      reviewedAt: benchTime,
      finishedAt: benchTime,
    })
    .returning();

  await db.insert(deviceCalibrations).values({
    deviceId: d[4].id,
    runId: benchRun.id,
    blocks: { par: { coefficients: benchCoefficients } },
    approvedBy: user.id,
    writtenToDeviceAt: benchTime,
    writeResults: { par: { verified: true } },
  });
  console.log("  Created 1 approved calibration run and the MiniPAR's active calibration");
}
