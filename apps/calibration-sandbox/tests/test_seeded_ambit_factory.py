import json
import os
import struct
import unittest

from handler import handler

# The seed's own file, mounted here by test:run, so this runs the script the seed stores.
SCRIPT_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "seeded",
    "ambit_factory_calibration.py",
)

SPEC_OFFSET = [
    0.00196979, 0.00724927, 0.00319381, 0.001314659, 0.001468153,
    0.001858105, 0.001762778, 0.00521704, 0.001, 0.003,
]
SPEC_SENS = [
    34.950663, 65.289484, 72.697997, 63.273264, 56.73711,
    52.95866, 48.706781, 42.67167, 5.781618, 31.565986,
]
PAR_WEIGHT = [
    40.8063026, 42.1780116, 69.8493647, 85.8748691, 61.8955888,
    43.742399, 51.5713801, 14.7054614, -27.2526003, 19.3083196,
]

# get_spec_cal as the unit prints it, before any slope and intercept were written.
SPEC_CAL = "\n".join(
    [
        "spec_offset:" + ",".join(f"{value:.9g}" for value in SPEC_OFFSET),
        "spec_sens:" + ",".join(f"{value:.9g}" for value in SPEC_SENS),
        "par_weight:" + ",".join(f"{value:.9g}" for value in PAR_WEIGHT),
        "par_slope:1",
        "par_intercept:0",
    ]
)

ATIME, ASTEP, GAIN_LOW, GAIN_HIGH = 99, 499, 4, 3
FULL_SCALE = (ATIME + 1) * (ASTEP + 1)
NIR, CLEAR = 8, 9

# The counts each channel reads per ampere of lamp current, F1..F8, NIR, Clear.
COUNTS_PER_AMPERE = [605, 1202, 1510, 1655, 2051, 2125, 1999, 1437, 320, 4560]
DARK_COUNTS = 40

SLOPE, INTERCEPT = 1.25, 7.5
SWEEP = [0.4, 0.8, 2.4, 3.0, 4.0, 6.6, 0.0]

SCHEMA = {
    "blocks": {
        "par": {
            "slope": {"type": "number", "min": 0, "max": 100},
            "intercept": {"type": "number", "min": -500, "max": 500},
        },
        "led": {"act": {"type": "number", "min": 0.01, "max": 1}},
        "baseline": {"channels": {"type": "integer_array", "length": 6, "min": 0, "max": 16777215}},
    }
}


def f32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def cmd35(raw, flags=0):
    """What the unit answers cmd 35 with for these counts, in its own f32 arithmetic."""
    tint_ms = f32(f32(ATIME + 1) * f32(ASTEP + 1) * f32(2.78e-3))
    chan, par_tier2, clip_mask, sat_mask = [], f32(0.0), 0, 0
    for i, count in enumerate(raw):
        gain = f32(0.5 * 2 ** (GAIN_LOW if i < 4 else GAIN_HIGH))
        s = f32(f32(count / f32(gain * tint_ms)) - f32(SPEC_OFFSET[i]))
        if s < 0.0:
            s = 0.0
            clip_mask |= 1 << i
        chan.append(f32(s * f32(SPEC_SENS[i])))
        par_tier2 = f32(par_tier2 + f32(f32(PAR_WEIGHT[i]) * s))
        if count >= FULL_SCALE:
            sat_mask |= 1 << i
    flags |= (1 if sat_mask else 0) | (2 if clip_mask else 0)
    return {
        "format": 1,
        "atime": ATIME,
        "gain_low": GAIN_LOW,
        "gain_high": GAIN_HIGH,
        "astep": ASTEP,
        "flags": flags,
        "sat_mask": sat_mask,
        "clip_mask": clip_mask,
        "raw": raw,
        "chan": chan,
        "par": par_tier2,
        "par_tier2": par_tier2,
    }


def lamp_counts(current):
    if current == 0:
        return [0] * len(COUNTS_PER_AMPERE)
    return [round(per_ampere * current) + DARK_COUNTS for per_ampere in COUNTS_PER_AMPERE]


def sweep_point(current, raw=None, flags=0):
    """The reference reads the lamp's real light; the unit reads `raw`, which may be spoiled."""
    reference = SLOPE * cmd35(lamp_counts(current))["par_tier2"] + INTERCEPT if current else 0.0
    reading = cmd35(raw or lamp_counts(current), flags)
    return {
        "stimulus": current,
        "par_ref": reference,
        "spec_raw": json.dumps(reading),
        "pulse_leds": "Currents set to 0,0,0",
        "adpd": json.dumps({"sun": [10, 11, 12, 11, 10], "leaf": [5, 5, 6, 5, 5]}),
    }


def with_channel(current, channel, count):
    raw = lamp_counts(current)
    raw[channel] = count
    return raw


def par_sweep(spoil=None):
    """The seeded currents. At 0.8 A NIR reads nothing; at 6.6 A Clear reaches full scale."""
    points = {current: sweep_point(current) for current in SWEEP}
    points[0.8] = sweep_point(0.8, raw=with_channel(0.8, NIR, 0))
    points[6.6] = sweep_point(6.6, raw=with_channel(6.6, CLEAR, FULL_SCALE))
    if spoil:
        spoil(points)
    return [points[current] for current in SWEEP]


def run(spoil=None):
    with open(SCRIPT_PATH) as script:
        source = script.read()

    led_settings = [10, 20, 60, 90, 150, 250, 0]
    event = {
        "script": source,
        "series": {
            "spec_cal": [{"spec_cal": SPEC_CAL}],
            "par_sweep": par_sweep(spoil),
            "led_sweep": [
                {"stimulus": setting, "emit_ref": 2.0 * setting} for setting in led_settings
            ],
            "adpd_baseline": [{"channels": [120, 98, 110, 95, 101, 99]}],
        },
        "params": {},
        "outputSchema": SCHEMA,
    }
    return handler(event, None)


class SeededAmbitFactoryCalibrationTest(unittest.TestCase):
    def test_fits_slope_and_intercept_on_the_usable_points(self):
        result = run()

        self.assertEqual(result["status"], "computed", result)
        block = result["blocks"]["par"]
        self.assertEqual(block["status"], "computed", block.get("reason"))
        self.assertAlmostEqual(block["coefficients"]["slope"], SLOPE, places=6)
        self.assertAlmostEqual(block["coefficients"]["intercept"], INTERCEPT, places=4)
        self.assertEqual(block["quality"]["points"], 4)
        self.assertTrue(block["quality"]["firmware_math"]["passed"])

    def test_drops_the_clipped_and_saturated_points(self):
        quality = run()["blocks"]["par"]["quality"]

        clipped = "a channel clipped at its dark offset"
        self.assertEqual(
            quality["dropped"],
            [
                {"stimulus": 0.8, "because": [clipped, "clip_mask 0x100"]},
                {"stimulus": 6.6, "because": ["a channel at digital full scale", "sat_mask 0x200"]},
                {"stimulus": 0.0, "because": [clipped, "clip_mask 0x3ff"]},
            ],
        )

    def test_records_the_adpd_trace_with_the_pulse_leds_off(self):
        adpd = run()["blocks"]["par"]["quality"]["adpd"]

        self.assertEqual(len(adpd), len(SWEEP))
        self.assertTrue(all(point["pulse_leds_off"] for point in adpd))
        self.assertEqual(adpd[0]["means"], {"sun": 10.8, "leaf": 5.2})

    def test_rejects_three_usable_points_naming_the_minimum(self):
        def analog_saturation_at_4_a(points):
            points[4.0] = sweep_point(4.0, flags=1 << 2)

        block = run(analog_saturation_at_4_a)["blocks"]["par"]

        self.assertEqual(block["status"], "rejected")
        self.assertNotIn("coefficients", block)
        self.assertIn("at least 4 usable sweep points are required, got 3", block["reason"])
        self.assertIn(
            {"stimulus": 4.0, "because": ["analog saturation"]}, block["quality"]["dropped"]
        )

    def test_rejects_a_tier_2_par_its_own_counts_do_not_give(self):
        def tier_2_one_percent_high_at_2_4_a(points):
            reading = json.loads(points[2.4]["spec_raw"])
            reading["par_tier2"] = reading["par_tier2"] * 1.01
            points[2.4]["spec_raw"] = json.dumps(reading)

        block = run(tier_2_one_percent_high_at_2_4_a)["blocks"]["par"]

        self.assertEqual(block["status"], "rejected")
        self.assertNotIn("coefficients", block)
        self.assertIn(
            "the firmware's par_tier2 does not match its own raw counts and get_spec_cal",
            block["reason"],
        )
        mismatches = block["quality"]["firmware_math"]["mismatches"]
        self.assertEqual(len(mismatches), 1, mismatches)
        self.assertTrue(mismatches[0].startswith("at 2.4 A, par_tier2: device "), mismatches[0])


if __name__ == "__main__":
    unittest.main()
