import unittest

from qc import assess_linear_fit, assess_multilinear_fit, assess_origin_fit

# A clean bench sweep: y = 1.19 * x with negligible noise.
CLEAN_X = [1.1, 148.2, 431.7, 540.1, 715.3, 1182.4]
CLEAN_Y = [1.3, 176.4, 513.7, 642.7, 851.2, 1407.1]
CLEAN_DRIVE = [0.0, 0.8, 2.4, 3.0, 4.0, 6.6]
BOUNDS = {"coefficient_min": 0.05, "coefficient_max": 100.0}


class AssessOriginFitTest(unittest.TestCase):
    def test_clean_sweep_passes(self):
        record = assess_origin_fit(CLEAN_X, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertTrue(record["passed"], record["reasons"])
        self.assertAlmostEqual(record["coefficient"], 1.19, places=2)
        self.assertGreaterEqual(record["r2"], 0.99)

    def test_record_carries_thresholds(self):
        record = assess_origin_fit(CLEAN_X, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertEqual(record["fit"], "through_origin")
        self.assertEqual(record["thresholds"]["coefficient_min"], 0.05)

    def test_noisy_sweep_fails_r2(self):
        noisy_y = [900.0, 100.0, 600.0, 300.0, 1200.0, 700.0]
        record = assess_origin_fit(CLEAN_X, noisy_y, CLEAN_DRIVE, **BOUNDS)
        self.assertFalse(record["passed"])

    def test_non_monotonic_device_readings_fail(self):
        x = [1.0, 500.0, 100.0, 540.0, 715.0, 1182.0]
        record = assess_origin_fit(x, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("monotonic" in reason for reason in record["reasons"]))

    def test_non_finite_values_fail_closed(self):
        x = [float("inf"), *CLEAN_X[1:]]
        record = assess_origin_fit(x, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("finite" in reason for reason in record["reasons"]))

    def test_non_monotonic_reference_readings_fail(self):
        y = [1.3, 600.0, 176.4, 642.7, 851.2, 1407.1]
        record = assess_origin_fit(CLEAN_X, y, CLEAN_DRIVE, **BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("reference readings" in reason for reason in record["reasons"]))

    def test_negative_values_fail(self):
        x = [-1.0, *CLEAN_X[1:]]
        record = assess_origin_fit(x, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertFalse(record["passed"])

    def test_coefficient_outside_bounds_fails(self):
        record = assess_origin_fit(
            CLEAN_X, CLEAN_Y, CLEAN_DRIVE, coefficient_min=5.0, coefficient_max=100.0
        )
        self.assertFalse(record["passed"])

    def test_fewer_than_three_points_fail(self):
        record = assess_origin_fit([1.0, 2.0], [1.1, 2.2], [0, 1], **BOUNDS)
        self.assertFalse(record["passed"])

    def test_zero_span_fails(self):
        record = assess_origin_fit([5.0] * 4, [5.0] * 4, [0, 1, 2, 3], **BOUNDS)
        self.assertFalse(record["passed"])

    def test_mismatched_lengths_raise(self):
        with self.assertRaises(ValueError):
            assess_origin_fit([1.0], [1.0, 2.0], [0], **BOUNDS)


# The simplest procedure: three light levels read by hand, y = 0.96 * x - 1.08.
LINEAR_X = [8.33, 150.0, 420.0]
LINEAR_Y = [6.92, 142.92, 402.12]
LINEAR_BOUNDS = {"slope_min": 0.1, "slope_max": 10.0}


class AssessLinearFitTest(unittest.TestCase):
    def test_three_manual_points_pass(self):
        record = assess_linear_fit(LINEAR_X, LINEAR_Y, **LINEAR_BOUNDS)
        self.assertTrue(record["passed"], record["reasons"])
        self.assertAlmostEqual(record["slope"], 0.96, places=2)
        self.assertAlmostEqual(record["intercept"], -1.08, places=1)
        self.assertEqual(record["fit"], "linear")

    def test_stimulus_is_optional(self):
        # A manual procedure's light levels need not be ordered or even known.
        without = assess_linear_fit(LINEAR_X, LINEAR_Y, **LINEAR_BOUNDS)
        with_drive = assess_linear_fit(LINEAR_X, LINEAR_Y, [1, 2, 3], **LINEAR_BOUNDS)
        self.assertEqual(without["slope"], with_drive["slope"])
        self.assertTrue(with_drive["passed"])

    def test_two_points_are_refused(self):
        # Two points always fit a line exactly, so R-squared proves nothing.
        record = assess_linear_fit(LINEAR_X[:2], LINEAR_Y[:2], **LINEAR_BOUNDS)
        self.assertFalse(record["passed"])
        self.assertIn("at least three calibration points are required, got 2", record["reasons"])

    def test_intercept_bounds_gate(self):
        record = assess_linear_fit(
            LINEAR_X, LINEAR_Y, **LINEAR_BOUNDS, intercept_min=0.0, intercept_max=100.0
        )
        self.assertFalse(record["passed"])
        self.assertIn(
            "intercept",
            [entry["values"].get("coefficient") for entry in record["reason_codes"]],
        )

    def test_noisy_points_fail_r2(self):
        record = assess_linear_fit([8.33, 150.0, 420.0], [300.0, 10.0, 200.0], **LINEAR_BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("R-squared" in reason for reason in record["reasons"]))

    def test_monotonicity_is_checked_when_a_stimulus_is_given(self):
        # Reference rising while the device falls with the stimulus is a rig fault.
        record = assess_linear_fit([10.0, 20.0, 5.0], [10.0, 20.0, 30.0], [1, 2, 3], **LINEAR_BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("not monotonic" in reason for reason in record["reasons"]))

    def test_reference_monotonicity_is_checked_when_a_stimulus_is_given(self):
        # The device tracks the stimulus but the reference does not: a meter fault.
        record = assess_linear_fit([10.0, 20.0, 30.0], [10.0, 30.0, 5.0], [1, 2, 3], **LINEAR_BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("reference readings" in reason for reason in record["reasons"]))

    def test_non_finite_input_fails_closed(self):
        record = assess_linear_fit([1.0, 2.0, float("nan")], [1.0, 2.0, 3.0], **LINEAR_BOUNDS)
        self.assertFalse(record["passed"])
        self.assertIn("all calibration values must be finite", record["reasons"])

    def test_mismatched_lengths_raise(self):
        with self.assertRaises(ValueError):
            assess_linear_fit([1.0, 2.0, 3.0], [1.0, 2.0], **LINEAR_BOUNDS)


# A spectral bench: three channel counts per point, the reference PAR a known
# combination of them, so the fit has coefficients to recover.
SPECTRAL_COEFFICIENTS = [0.00786, 0.00344, 0.00285]
SPECTRAL_INTERCEPT = -0.34
SPECTRAL_ROWS = [
    [19.0, 53.0, 79.0],
    [11.0, 30.0, 40.0],
    [14.0, 41.0, 60.0],
    [25.0, 70.0, 96.0],
    [8.0, 22.0, 31.0],
    [30.0, 88.0, 120.0],
    [5.0, 15.0, 20.0],
]
SPECTRAL_Y = [
    sum(coefficient * value for coefficient, value in zip(SPECTRAL_COEFFICIENTS, row))
    + SPECTRAL_INTERCEPT
    for row in SPECTRAL_ROWS
]


class AssessMultilinearFitTest(unittest.TestCase):
    def test_channel_coefficients_are_recovered(self):
        record = assess_multilinear_fit(SPECTRAL_ROWS, SPECTRAL_Y)
        self.assertTrue(record["passed"], record["reasons"])
        self.assertEqual(record["fit"], "multilinear")
        for fitted, expected in zip(record["coefficients"], SPECTRAL_COEFFICIENTS):
            self.assertAlmostEqual(fitted, expected, places=6)
        self.assertAlmostEqual(record["intercept"], SPECTRAL_INTERCEPT, places=6)
        self.assertEqual(record["channels"], 3)
        self.assertEqual(record["points"], 7)
        self.assertEqual(record["rank"], 4)

    def test_exact_fit_is_refused(self):
        # Four points fit three channels plus an intercept exactly, so R-squared proves nothing.
        record = assess_multilinear_fit(SPECTRAL_ROWS[:4], SPECTRAL_Y[:4])
        self.assertFalse(record["passed"])
        self.assertIn(
            "at least 5 calibration points are required for 3 channels, got 4", record["reasons"]
        )

    def test_underdetermined_fit_is_refused_without_calling_the_channels_collinear(self):
        record = assess_multilinear_fit(SPECTRAL_ROWS[:3], SPECTRAL_Y[:3])
        self.assertFalse(record["passed"])
        self.assertIn(
            "at least 5 calibration points are required for 3 channels, got 3", record["reasons"]
        )
        self.assertFalse(any("collinear" in reason for reason in record["reasons"]))

    def test_collinear_channels_fail(self):
        rows = [[row[0], row[1], 2.0 * row[0]] for row in SPECTRAL_ROWS]
        record = assess_multilinear_fit(rows, SPECTRAL_Y)
        self.assertFalse(record["passed"])
        self.assertTrue(any("collinear" in reason for reason in record["reasons"]))

    def test_coefficient_bounds_gate(self):
        record = assess_multilinear_fit(
            SPECTRAL_ROWS, SPECTRAL_Y, coefficient_min=0.005, coefficient_max=1.0
        )
        self.assertFalse(record["passed"])
        reason = next(reason for reason in record["reasons"] if "channel coefficient" in reason)
        # A script joins its reasons with "; ", so one reason must not hold that separator itself.
        self.assertNotIn("; ", reason)

    def test_intercept_bounds_gate(self):
        record = assess_multilinear_fit(SPECTRAL_ROWS, SPECTRAL_Y, intercept_min=0.0)
        self.assertFalse(record["passed"])
        self.assertIn(
            "intercept",
            [entry["values"].get("coefficient") for entry in record["reason_codes"]],
        )

    def test_noisy_points_fail_r2(self):
        scrambled = [SPECTRAL_Y[index] for index in (3, 0, 5, 1, 6, 2, 4)]
        record = assess_multilinear_fit(SPECTRAL_ROWS, scrambled)
        self.assertFalse(record["passed"])
        self.assertTrue(any("R-squared" in reason for reason in record["reasons"]))

    def test_non_finite_input_fails_closed(self):
        rows = [[float("nan"), *SPECTRAL_ROWS[0][1:]], *SPECTRAL_ROWS[1:]]
        record = assess_multilinear_fit(rows, SPECTRAL_Y)
        self.assertFalse(record["passed"])
        self.assertIn("all calibration values must be finite", record["reasons"])
        self.assertFalse(any("collinear" in reason for reason in record["reasons"]))

    def test_ragged_rows_raise(self):
        with self.assertRaises(ValueError):
            assess_multilinear_fit([[1.0, 2.0], [1.0]], [1.0, 2.0])

    def test_mismatched_lengths_raise(self):
        with self.assertRaises(ValueError):
            assess_multilinear_fit(SPECTRAL_ROWS, SPECTRAL_Y[:-1])


if __name__ == "__main__":
    unittest.main()


class ResidualReportTest(unittest.TestCase):
    """The summary numbers say a fit is poor; the residuals say which reading made it so."""

    def test_clean_sweep_reports_one_residual_per_point(self):
        record = assess_origin_fit(CLEAN_X, CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        self.assertEqual(len(record["residuals"]), len(CLEAN_X))
        self.assertFalse(record["residuals_truncated"])
        self.assertLess(abs(record["worst_residual_fraction"]), 0.10)

    def test_one_bad_reading_is_named(self):
        spoiled = list(CLEAN_Y)
        spoiled[3] = spoiled[3] * 1.4
        record = assess_origin_fit(CLEAN_X, spoiled, CLEAN_DRIVE, **BOUNDS)
        self.assertEqual(record["worst_index"], 3)
        self.assertGreater(abs(record["worst_residual"]), 0.0)

    def test_linear_fit_names_the_reading_that_dragged_it(self):
        spoiled = list(CLEAN_Y)
        spoiled[1] = spoiled[1] + 300.0
        record = assess_linear_fit(
            CLEAN_X, spoiled, CLEAN_DRIVE, slope_min=0.05, slope_max=100.0
        )
        self.assertEqual(record["worst_index"], 1)

    # Enough points that the outlier cannot simply pull the fit onto itself: with only as
    # many points as parameters its leverage hides it, and the largest residual lands
    # somewhere innocent.
    def test_multilinear_fit_names_the_reading_that_dragged_it(self):
        rows = [
            [1.0, 0.0], [0.0, 1.0], [2.0, 1.0], [1.0, 2.0], [3.0, 1.0],
            [1.0, 3.0], [2.0, 2.0], [4.0, 1.0], [1.0, 4.0], [3.0, 3.0],
        ]
        y = [2.0 * a + 3.0 * b + 1.0 for a, b in rows]
        y[3] += 50.0
        record = assess_multilinear_fit(rows, y)
        self.assertEqual(record["worst_index"], 3)
        self.assertEqual(len(record["residuals"]), len(rows))

    def test_non_finite_residuals_report_none(self):
        record = assess_origin_fit(
            [float("inf"), *CLEAN_X[1:]], CLEAN_Y, CLEAN_DRIVE, **BOUNDS
        )
        self.assertEqual(record["residuals"], [])
        self.assertIsNone(record["worst_index"])


class WorstStimulusTest(unittest.TestCase):
    """The index is only meaningful inside the fitted set; the setpoint names the reading."""

    def test_origin_fit_names_the_setpoint(self):
        spoiled = list(CLEAN_Y)
        spoiled[3] = spoiled[3] * 1.4
        record = assess_origin_fit(CLEAN_X, spoiled, CLEAN_DRIVE, **BOUNDS)
        self.assertEqual(record["worst_stimulus"], CLEAN_DRIVE[3])

    def test_multilinear_fit_names_a_non_numeric_setpoint(self):
        rows = [
            [1.0, 0.0], [0.0, 1.0], [2.0, 1.0], [1.0, 2.0], [3.0, 1.0],
            [1.0, 3.0], [2.0, 2.0], [4.0, 1.0], [1.0, 4.0], [3.0, 3.0],
        ]
        y = [2.0 * a + 3.0 * b + 1.0 for a, b in rows]
        y[3] += 50.0
        filters = [f"filter e{index:03d}" for index in range(len(rows))]
        record = assess_multilinear_fit(rows, y, filters)
        self.assertEqual(record["worst_stimulus"], "filter e003")

    def test_setpoint_is_absent_when_the_caller_gave_none(self):
        record = assess_linear_fit(CLEAN_X, CLEAN_Y, slope_min=0.05, slope_max=100.0)
        self.assertIsNone(record["worst_stimulus"])


class ZeroSpanTest(unittest.TestCase):
    """A reference stuck on one value must fail the gate, not crash the run."""

    def test_origin_fit_survives_a_reference_that_never_moved(self):
        record = assess_origin_fit([1.0, 2.0, 3.0], [5.0, 5.0, 5.0], [0.0, 1.0, 2.0], **BOUNDS)
        self.assertFalse(record["passed"])
        self.assertTrue(any("non-zero" in reason for reason in record["reasons"]))

    def test_linear_fit_survives_a_reference_that_never_moved(self):
        record = assess_linear_fit(
            [1.0, 2.0, 3.0], [5.0, 5.0, 5.0], [0.0, 1.0, 2.0], slope_min=0.05, slope_max=100.0
        )
        self.assertFalse(record["passed"])


class ReasonCodeTest(unittest.TestCase):
    """Each failed check names the value it found, and carries a code with its values."""

    def assert_in_step(self, record):
        self.assertEqual(record["reasons"], [entry["reason"] for entry in record["reason_codes"]])

    def test_passing_fits_give_neither_a_reason_nor_a_code(self):
        for record in (
            assess_origin_fit(CLEAN_X, CLEAN_Y, CLEAN_DRIVE, **BOUNDS),
            assess_linear_fit(LINEAR_X, LINEAR_Y, **LINEAR_BOUNDS),
            assess_multilinear_fit(SPECTRAL_ROWS, SPECTRAL_Y),
        ):
            self.assertEqual(record["reasons"], [])
            self.assertEqual(record["reason_codes"], [])

    def test_slope_outside_its_range_gives_the_slope_and_the_range(self):
        record = assess_linear_fit(LINEAR_X, LINEAR_Y, slope_min=2.0, slope_max=10.0)

        self.assert_in_step(record)
        sentence = "slope 0.959993 must be finite and within [2.0, 10.0]"
        self.assertIn(sentence, record["reasons"])
        self.assertIn(
            {
                "code": "FIT_COEFFICIENT_OUT_OF_RANGE",
                "values": {
                    "coefficient": "slope",
                    "value": record["slope"],
                    "min": 2.0,
                    "max": 10.0,
                },
                "reason": sentence,
            },
            record["reason_codes"],
        )

    def test_origin_coefficient_outside_its_range_gives_the_coefficient(self):
        record = assess_origin_fit(
            CLEAN_X, CLEAN_Y, CLEAN_DRIVE, coefficient_min=5.0, coefficient_max=100.0
        )

        self.assert_in_step(record)
        self.assertEqual(record["reason_codes"][0]["code"], "FIT_COEFFICIENT_OUT_OF_RANGE")
        self.assertEqual(record["reason_codes"][0]["values"]["value"], record["coefficient"])
        self.assertIn(f"coefficient {record['coefficient']:.6g}", record["reasons"][0])

    def test_failed_fit_checks_give_the_value_reached_beside_the_threshold(self):
        record = assess_linear_fit([8.33, 150.0, 420.0], [300.0, 10.0, 200.0], **LINEAR_BOUNDS)
        by_code = {entry["code"]: entry["values"] for entry in record["reason_codes"]}

        self.assert_in_step(record)
        self.assertEqual(by_code["FIT_R2_BELOW_MIN"], {"value": record["r2"], "min": 0.99})
        self.assertEqual(by_code["FIT_NRMSE_ABOVE_MAX"], {"value": record["nrmse"], "max": 0.05})
        self.assertEqual(
            by_code["FIT_RESIDUAL_ABOVE_MAX"],
            {"value": record["max_residual_fraction"], "max": 0.10},
        )
        self.assertIn(f"R-squared {record['r2']:.6g} must be at least 0.99", record["reasons"])

    def test_free_fit_intercept_gives_its_fraction_of_full_scale(self):
        shifted = [value + 100.0 for value in CLEAN_Y]
        record = assess_origin_fit(CLEAN_X, shifted, CLEAN_DRIVE, **BOUNDS)
        by_code = {entry["code"]: entry["values"] for entry in record["reason_codes"]}

        self.assert_in_step(record)
        self.assertEqual(
            by_code["FIT_INTERCEPT_ABOVE_MAX"],
            {"value": record["free_intercept_fraction"], "max": 0.05},
        )

    def test_too_few_points_gives_the_count_and_the_requirement(self):
        record = assess_multilinear_fit(SPECTRAL_ROWS[:4], SPECTRAL_Y[:4])

        self.assert_in_step(record)
        self.assertIn(
            {
                "code": "FIT_TOO_FEW_POINTS",
                "values": {"points": 4, "required": 5},
                "reason": "at least 5 calibration points are required for 3 channels, got 4",
            },
            record["reason_codes"],
        )

    def test_checks_without_a_value_carry_their_code(self):
        record = assess_origin_fit([-1.0, *CLEAN_X[1:]], CLEAN_Y, CLEAN_DRIVE, **BOUNDS)
        codes = [entry["code"] for entry in record["reason_codes"]]

        self.assert_in_step(record)
        self.assertIn("FIT_NEGATIVE", codes)

    def test_channel_coefficient_names_the_first_channel_out_of_bounds(self):
        record = assess_multilinear_fit(
            SPECTRAL_ROWS, SPECTRAL_Y, coefficient_min=0.005, coefficient_max=1.0
        )
        entry = next(
            entry
            for entry in record["reason_codes"]
            if entry["code"] == "FIT_COEFFICIENT_OUT_OF_RANGE"
        )

        self.assert_in_step(record)
        self.assertEqual(entry["values"]["coefficient"], "coefficients[1]")
        self.assertEqual(entry["values"]["value"], record["coefficients"][1])

    def test_conditioning_gives_the_condition_number(self):
        rows = [
            [row[0], row[1], 2.0 * row[0] + 0.01 * index] for index, row in enumerate(SPECTRAL_ROWS)
        ]
        record = assess_multilinear_fit(rows, SPECTRAL_Y)
        by_code = {entry["code"]: entry["values"] for entry in record["reason_codes"]}

        self.assert_in_step(record)
        self.assertEqual(
            by_code["FIT_ILL_CONDITIONED"],
            {"value": record["condition_number"], "max": 1000.0},
        )
