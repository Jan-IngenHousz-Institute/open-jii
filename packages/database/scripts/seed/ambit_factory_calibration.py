import json
import math

from qc import assess_origin_fit

# PAR on firmware 1.2.0 and later is par = slope * par_tier2 + intercept, where par_tier2 is
# the firmware's weighted sum of its ten offset-corrected channels. The pair is fitted by least
# squares on the usable sweep points, and each gate below names its threshold when it fails.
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

# The firmware's own arithmetic, recomputed from the raw counts and get_spec_cal: f32 on the
# device against f64 here.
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
        order = sorted(range(len(drive)), key=lambda i: drive[i])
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
