import json
import math
import os
import unittest

from handler import handler

# The seed's own file, mounted here by test:run, so this runs the script the seed stores.
SCRIPT_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "seeded",
    "multispeq_spad_calibration.py",
)

# The SPAD value printed on each card panel. The gain is set on panel 9.
PANEL_SPAD = {2: 4.6, 3: 11.9, 4: 19.4, 6: 27.8, 7: 35.2, 8: 41.7, 9: 48.3, 10: 55.6, 11: 62.4, 12: 70.1}
PANELS = [2, 3, 4, 6, 7, 8, 10, 11, 12]

# The unit the cards are read on: its 655 nm detector reads this far below true zero, and
# SPAD is this scale times its absorbance difference, which is zero on panel 9.
OFFSET, SCALE = -40, 85.0
YINT = PANEL_SPAD[9]
BLANK = 10000.0
ABSORBANCE_950_PER_SPAD = 0.002

SCHEMA = {
    "blocks": {
        "spad": {"offset": {"type": "number"}, "scale": {"type": "number"}, "yint": {"type": "number"}}
    }
}


def spad_reply(spad):
    """The protocol's reply for a panel of this SPAD, as the firmware prints it."""
    da950 = ABSORBANCE_950_PER_SPAD * (spad - YINT)
    da = (spad - YINT) / SCALE
    v655 = OFFSET + (BLANK - OFFSET) * 10 ** -(da + da950)
    v950 = BLANK * 10 ** -da950
    absorbance = [
        [round(v655, 2), BLANK, 0.0, round(math.log10(BLANK / v655), 6), 2, 3, 655],
        [round(v950, 2), BLANK, 0.0, round(math.log10(BLANK / v950), 6), 6, 3, 950],
    ]
    return json.dumps(
        {
            "device_name": "MultispeQ",
            "device_version": "2",
            "device_id": "0a:1b:2c:3d",
            "device_battery": 87,
            "device_firmware": 3.211,
            "sample": [
                {
                    "ri": [1, 4242],
                    "protocol_id": "",
                    "set": [
                        {
                            "label": "spad",
                            "absorbance": absorbance,
                            "spad": [0.0, 70.0, 0.0, 0.0],
                            "data_raw": [],
                        }
                    ],
                }
            ],
        }
    )


def panels(readings=None, references=None):
    """One series per panel; `readings` and `references` override what a panel reads and says."""
    readings = readings or {}
    references = references or {}
    return {
        f"panel_{panel}": [
            {
                "spad_ref": references.get(panel, PANEL_SPAD[panel]),
                "spad": spad_reply(readings.get(panel, PANEL_SPAD[panel])),
            }
        ]
        for panel in PANELS
    }


def run(series):
    with open(SCRIPT_PATH) as script:
        source = script.read()

    event = {
        "script": source,
        "series": {"gain": [{"gain": "{}"}], **series},
        "params": {},
        "outputSchema": SCHEMA,
    }
    return handler(event, None)


class SeededMultispeqSpadCalibrationTest(unittest.TestCase):
    def test_recovers_the_offset_scale_and_y_intercept_the_cards_were_read_with(self):
        result = run(panels())

        self.assertEqual(result["status"], "computed", result)
        block = result["blocks"]["spad"]
        self.assertEqual(block["status"], "computed", block.get("reason"))
        self.assertEqual(block["coefficients"]["offset"], OFFSET)
        self.assertAlmostEqual(block["coefficients"]["scale"], SCALE, places=2)
        self.assertAlmostEqual(block["coefficients"]["yint"], YINT, places=2)
        self.assertGreater(block["quality"]["r2"], 0.9999)
        self.assertTrue(block["quality"]["passed"])

    def test_reads_every_panel_back_as_its_printed_value(self):
        quality = run(panels())["blocks"]["spad"]["quality"]

        for fitted, panel in zip(quality["spad"], PANELS):
            self.assertAlmostEqual(fitted, PANEL_SPAD[panel], delta=0.05)
        self.assertEqual(len(quality["chart"]["points"]), len(PANELS))

    def test_records_the_envelope_serial_when_the_operator_typed_one(self):
        series = {**panels(), "card_envelope": [{"serial": "SPAD-2026-0117"}]}

        self.assertEqual(run(series)["blocks"]["spad"]["quality"]["envelope_serial"], "SPAD-2026-0117")
        self.assertIsNone(run(panels())["blocks"]["spad"]["quality"]["envelope_serial"])

    def test_rejects_a_fit_below_the_r2_bar_naming_it(self):
        swapped = {2: PANEL_SPAD[12], 12: PANEL_SPAD[2], 3: PANEL_SPAD[11], 11: PANEL_SPAD[3]}

        block = run(panels(references=swapped))["blocks"]["spad"]

        self.assertEqual(block["status"], "rejected")
        self.assertNotIn("coefficients", block)
        self.assertRegex(block["reason"], r"r² 0\.\d{3} is below 0\.97")
        self.assertFalse(block["quality"]["passed"])
        [code] = block["quality"]["reason_codes"]
        self.assertEqual(code["code"], "FIT_R2_BELOW_MIN")
        self.assertEqual(code["reason"], block["reason"])
        self.assertEqual(code["values"]["min"], 0.97)
        self.assertLess(code["values"]["value"], 0.97)

    def test_rejects_panels_that_all_read_alike_as_a_failed_regression(self):
        alike = {panel: PANEL_SPAD[9] for panel in PANELS}

        block = run(panels(readings=alike))["blocks"]["spad"]

        self.assertEqual(block["status"], "rejected")
        self.assertEqual(block["reason"], "the linear regression failed at every offset")
        self.assertEqual(
            block["quality"]["reason_codes"],
            [{"code": "FIT_NO_SPAN", "values": {}, "reason": block["reason"]}],
        )

    def test_rejects_a_panel_that_reflected_no_light_as_one_without_an_absorbance(self):
        series = panels()
        reply = json.loads(series["panel_2"][0]["spad"])
        reply["sample"][0]["set"][0]["absorbance"][1][0] = 0.0
        series["panel_2"][0]["spad"] = json.dumps(reply)

        block = run(series)["blocks"]["spad"]

        self.assertEqual(block["status"], "rejected")
        self.assertEqual(
            [code["code"] for code in block["quality"]["reason_codes"]], ["FIT_NOT_FINITE"]
        )

    def test_carries_no_reason_code_on_a_fit_that_passes(self):
        self.assertEqual(run(panels())["blocks"]["spad"]["quality"]["reason_codes"], [])


if __name__ == "__main__":
    unittest.main()
