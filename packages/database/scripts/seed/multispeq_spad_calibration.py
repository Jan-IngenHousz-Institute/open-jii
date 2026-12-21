import json
import math

# The card panels read after the gain step on panel 9, in the order the bench takes them.
PANELS = [2, 3, 4, 6, 7, 8, 10, 11, 12]

# The offset is searched on the reference script's grid, -200 up to but not including 200.
OFFSET_FROM = -200
OFFSET_TO = 200
OFFSET_STEP = 10
OFFSET_RANGE = (-400, 400)
MIN_R2 = 0.97


def absorbance_entries(reply):
    """The spad protocol's absorbance list: 655 nm first, 950 nm second, as the firmware prints them."""
    pending = [json.loads(str(reply))]
    while pending:
        node = pending.pop(0)
        if isinstance(node, dict):
            if "absorbance" in node:
                return node["absorbance"]
            pending.extend(node.values())
        elif isinstance(node, list):
            pending.extend(node)
    raise ValueError("the spad reading carries no absorbance list")


def panel_reading(panel):
    frame = inputs[f"panel_{panel}"]
    entries = absorbance_entries(frame["spad"].iloc[0])
    # Each entry is [sample, blank, offset, absorbance, light, detector, wavelength].
    return {
        "panel": panel,
        "v655": float(entries[0][0]),
        "r655": float(entries[0][1]),
        "v950": float(entries[1][0]),
        "r950": float(entries[1][1]),
        "spad_ref": float(frame["spad_ref"].iloc[0]),
    }


def delta_absorbance(reading, offset):
    """DA655 at the offset less DA950, or None where a logarithm has no value."""
    shifted = [
        reading["r655"] - offset,
        reading["v655"] - offset,
        reading["r950"],
        reading["v950"],
    ]
    if any(value <= 0 for value in shifted):
        return None
    da655 = math.log10(shifted[0]) - math.log10(shifted[1])
    da950 = math.log10(shifted[2]) - math.log10(shifted[3])
    return da655 - da950


def linear_regression(x, y):
    """Least squares y = m * x + b with the coefficient of determination, or None if x does not vary."""
    n = len(x)
    sum_x = sum(x)
    sum_y = sum(y)
    sum_xy = sum(a * b for a, b in zip(x, y))
    sum_xx = sum(a * a for a in x)
    sum_yy = sum(b * b for b in y)
    spread_x = n * sum_xx - sum_x * sum_x
    spread_y = n * sum_yy - sum_y * sum_y
    if spread_x <= 0 or spread_y <= 0:
        return None
    m = (n * sum_xy - sum_x * sum_y) / spread_x
    b = (sum_y - m * sum_x) / n
    r = (n * sum_xy - sum_x * sum_y) / math.sqrt(spread_x * spread_y)
    return {"m": m, "b": b, "r2": r * r}


readings = [panel_reading(panel) for panel in PANELS]
references = [reading["spad_ref"] for reading in readings]

# The offset whose line fits best, as the reference script picks it: a strictly higher r²
# wins, so the lowest offset keeps a tie.
best = None
for offset in range(OFFSET_FROM, OFFSET_TO, OFFSET_STEP):
    da = [delta_absorbance(reading, offset) for reading in readings]
    if any(value is None for value in da):
        continue
    fit = linear_regression(da, references)
    if fit is not None and (best is None or fit["r2"] > best["r2"]):
        best = {"offset": offset, "da": da, **fit}

reasons = []
if best is None:
    reasons.append("the linear regression failed at every offset")
else:
    if best["r2"] < MIN_R2:
        reasons.append(f"r² {best['r2']:.3f} is below {MIN_R2}")
    if not OFFSET_RANGE[0] < best["offset"] < OFFSET_RANGE[1]:
        reasons.append(
            f"the offset {best['offset']} is outside {OFFSET_RANGE[0]} to {OFFSET_RANGE[1]}"
        )

quality = {
    "passed": not reasons,
    "reasons": reasons,
    "r2": None if best is None else round(best["r2"], 5),
    "offset": None if best is None else best["offset"],
    "thresholds": {"r2_min": MIN_R2, "offset_range": list(OFFSET_RANGE)},
    "envelope_serial": (
        str(inputs["card_envelope"]["serial"].iloc[0]) if "card_envelope" in inputs else None
    ),
}

if best is None:
    submit({"spad": {"status": "rejected", "reason": "; ".join(reasons), "quality": quality}})
else:
    scale = round(best["m"], 4)
    yint = round(best["b"], 4)
    # What the unit will read each panel as once the coefficients are written.
    quality["spad"] = [round(yint + scale * value, 2) for value in best["da"]]
    quality["chart"] = {
        "x": "delta_absorbance",
        "y": "spad_ref",
        "points": [[value, reference] for value, reference in zip(best["da"], references)],
    }
    if reasons:
        submit({"spad": {"status": "rejected", "reason": "; ".join(reasons), "quality": quality}})
    else:
        submit(
            {
                "spad": {
                    "status": "computed",
                    "coefficients": {"offset": best["offset"], "scale": scale, "yint": yint},
                    "quality": quality,
                }
            }
        )
