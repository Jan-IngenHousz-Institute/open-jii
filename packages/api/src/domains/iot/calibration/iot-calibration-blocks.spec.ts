import { describe, expect, it } from "vitest";

import type { CalibrationOutputSchema, OutputSchemaViolation } from "./iot-calibration.schema.ts";
import {
  appliedCalibrationBlocks,
  blocksInForce,
  hasComputedBlock,
  supersededBlocks,
  validateCalibrationBlocks,
} from "./iot-calibration.schema.ts";

const AMBIT_SCHEMA: CalibrationOutputSchema = {
  blocks: {
    par: { spec: { type: "number", min: 0.05, max: 100.0 } },
    baseline: { channels: { type: "integer_array", length: 6, min: 0, max: 16_777_215 } },
  },
};

function checks(violations: OutputSchemaViolation[]) {
  return violations.map(({ code, values }) => ({ code, values }));
}

describe("validateCalibrationBlocks", () => {
  it("accepts blocks matching the schema", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: 1.19 }, quality: { passed: true } },
        baseline: {
          status: "computed",
          coefficients: { channels: [1021, 987, 1103, 954, 1200, 1015] },
        },
      },
      AMBIT_SCHEMA,
    );
    expect(reasons).toEqual([]);
  });

  it("flags missing and undeclared blocks", () => {
    const reasons = validateCalibrationBlocks(
      { extra: { status: "computed", coefficients: { x: 1 } } },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      { code: "SCHEMA_BLOCK_MISSING", values: { block: "par" } },
      { code: "SCHEMA_BLOCK_MISSING", values: { block: "baseline" } },
      { code: "SCHEMA_BLOCK_UNDECLARED", values: { block: "extra" } },
    ]);
    expect(reasons[0].message).toBe("Block 'par' is required by the output schema but missing");
  });

  it("flags out-of-bounds and undeclared coefficients", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: 250.0, stray: 1 } },
        baseline: { status: "computed", coefficients: { channels: [1, 2, 3, 4, 5, 6] } },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      { code: "COEFFICIENT_ABOVE_MAX", values: { coefficient: "par.spec", value: 250, max: 100 } },
      { code: "COEFFICIENT_UNDECLARED", values: { coefficient: "par.stray" } },
    ]);
    expect(reasons[0].message).toBe("Coefficient 'par.spec' is 250, above the allowed maximum 100");
  });

  it("flags non-finite numbers and wrong-length arrays", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: Number.NaN } },
        baseline: { status: "computed", coefficients: { channels: [1, 2, 3] } },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      { code: "COEFFICIENT_NOT_FINITE", values: { coefficient: "par.spec" } },
      {
        code: "COEFFICIENT_WRONG_LENGTH",
        values: { coefficient: "baseline.channels", length: 3, expected: 6 },
      },
    ]);
  });

  it("flags a declared coefficient the block left out", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: {} },
        baseline: { status: "computed", coefficients: { channels: [1, 2, 3, 4, 5, 6] } },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      { code: "COEFFICIENT_MISSING", values: { coefficient: "par.spec" } },
    ]);
  });

  it("flags a number below the allowed minimum", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: 0.001 } },
        baseline: { status: "computed", coefficients: { channels: [1, 2, 3, 4, 5, 6] } },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      {
        code: "COEFFICIENT_BELOW_MIN",
        values: { coefficient: "par.spec", value: 0.001, min: 0.05 },
      },
    ]);
    expect(reasons[0].message).toBe(
      "Coefficient 'par.spec' is 0.001, below the allowed minimum 0.05",
    );
  });

  it("flags an integer array given as a scalar", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: 1.19 } },
        baseline: { status: "computed", coefficients: { channels: 1021 } },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      { code: "COEFFICIENT_NOT_LIST", values: { coefficient: "baseline.channels" } },
    ]);
    expect(reasons[0].message).toBe("Coefficient 'baseline.channels' must be an integer array");
  });

  it("flags each array entry that is fractional or out of bounds", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: { status: "computed", coefficients: { spec: 1.19 } },
        baseline: {
          status: "computed",
          coefficients: { channels: [1.5, -1, 16_777_216, 4, 5, 6] },
        },
      },
      AMBIT_SCHEMA,
    );
    expect(checks(reasons)).toEqual([
      {
        code: "COEFFICIENT_NOT_INTEGER",
        values: { coefficient: "baseline.channels[0]", value: 1.5 },
      },
      {
        code: "COEFFICIENT_BELOW_MIN",
        values: { coefficient: "baseline.channels[1]", value: -1, min: 0 },
      },
      {
        code: "COEFFICIENT_ABOVE_MAX",
        values: { coefficient: "baseline.channels[2]", value: 16_777_216, max: 16_777_215 },
      },
    ]);
  });

  describe("number arrays", () => {
    const SPECTRAL_SCHEMA: CalibrationOutputSchema = {
      blocks: {
        spec: { channel_coefficients: { type: "number_array", length: 3, min: -1, max: 1 } },
      },
    };

    it("accepts fractional and signed entries within bounds", () => {
      const reasons = validateCalibrationBlocks(
        {
          spec: {
            status: "computed",
            coefficients: { channel_coefficients: [0.00785574, -0.000739113, 0] },
          },
        },
        SPECTRAL_SCHEMA,
      );
      expect(reasons).toEqual([]);
    });

    it("flags a number array given as a scalar", () => {
      const reasons = validateCalibrationBlocks(
        { spec: { status: "computed", coefficients: { channel_coefficients: 0.5 } } },
        SPECTRAL_SCHEMA,
      );
      expect(checks(reasons)).toEqual([
        { code: "COEFFICIENT_NOT_LIST", values: { coefficient: "spec.channel_coefficients" } },
      ]);
    });

    it("flags a wrong length and each entry out of bounds or not finite", () => {
      expect(
        checks(
          validateCalibrationBlocks(
            { spec: { status: "computed", coefficients: { channel_coefficients: [0.1, 0.2] } } },
            SPECTRAL_SCHEMA,
          ),
        ),
      ).toEqual([
        {
          code: "COEFFICIENT_WRONG_LENGTH",
          values: { coefficient: "spec.channel_coefficients", length: 2, expected: 3 },
        },
      ]);

      expect(
        checks(
          validateCalibrationBlocks(
            {
              spec: {
                status: "computed",
                coefficients: { channel_coefficients: [Number.NaN, -2, 1.5] },
              },
            },
            SPECTRAL_SCHEMA,
          ),
        ),
      ).toEqual([
        { code: "COEFFICIENT_NOT_FINITE", values: { coefficient: "spec.channel_coefficients[0]" } },
        {
          code: "COEFFICIENT_BELOW_MIN",
          values: { coefficient: "spec.channel_coefficients[1]", value: -2, min: -1 },
        },
        {
          code: "COEFFICIENT_ABOVE_MAX",
          values: { coefficient: "spec.channel_coefficients[2]", value: 1.5, max: 1 },
        },
      ]);
    });
  });

  // Whether a failed quality record rejects the block is the script's decision, not the
  // contract's: a script may still submit it computed, and the record then travels with it.
  it("does not fail a computed block on a failed QC record", () => {
    const reasons = validateCalibrationBlocks(
      {
        par: {
          status: "computed",
          coefficients: { spec: 1.19 },
          quality: { passed: false, reasons: ["R-squared must be at least 0.99"] },
        },
        baseline: { status: "computed", coefficients: { channels: [1, 2, 3, 4, 5, 6] } },
      },
      AMBIT_SCHEMA,
    );
    expect(reasons).toEqual([]);
  });

  // The bench session the all-or-nothing model rejected outright: one gain
  // fitted, one attempted and failed QC, one never attempted.
  describe("partial bench sessions", () => {
    const partial = {
      par: { status: "computed" as const, coefficients: { spec: 1.19 }, quality: { passed: true } },
      baseline: { status: "skipped" as const, reason: "dark fixture not confirmed" },
    };

    it("accepts a session where a declared block was skipped", () => {
      expect(validateCalibrationBlocks(partial, AMBIT_SCHEMA)).toEqual([]);
    });

    it("does not check coefficients on rejected or skipped blocks", () => {
      const reasons = validateCalibrationBlocks(
        {
          par: {
            status: "rejected",
            quality: { passed: false, reasons: ["R-squared must be at least 0.99"] },
          },
          baseline: { status: "skipped", reason: "no dark fixture" },
        },
        AMBIT_SCHEMA,
      );
      expect(reasons).toEqual([]);
    });

    it("applies only the computed blocks, stripped of their status", () => {
      expect(appliedCalibrationBlocks(partial)).toEqual({
        par: { coefficients: { spec: 1.19 }, quality: { passed: true } },
      });
    });

    // The fit record (points, residuals) is what the review chart draws, so an
    // applied block carries it along with the coefficients.
    it("keeps a computed block's fit record on the applied block", () => {
      const applied = appliedCalibrationBlocks({
        par: {
          status: "computed",
          coefficients: { spec: 1.19 },
          fit: { r_squared: 0.998, points: [[402.1, 420]] },
        },
      });
      expect(applied.par.fit).toEqual({ r_squared: 0.998, points: [[402.1, 420]] });
    });

    it("knows when a session produced nothing to apply", () => {
      expect(hasComputedBlock(partial)).toBe(true);
      expect(
        hasComputedBlock({
          par: { status: "rejected", reason: "fit failed" },
          baseline: { status: "skipped", reason: "no fixture" },
        }),
      ).toBe(false);
    });
  });
});

describe("supersededBlocks", () => {
  const PAR = { coefficients: { slope: 0.96 } };
  const SPEC = { coefficients: { channels: [1, 2] } };

  /** Newest first, as a device's history is read. */
  const LATER = [
    { blocks: { par: PAR, led: PAR }, validFrom: "2026-09-03T08:00:00.000Z" },
    { blocks: { par: PAR }, validFrom: "2026-09-02T08:00:00.000Z" },
  ];

  it("dates a block at the first later approval that holds it", () => {
    expect(supersededBlocks({ par: PAR, led: PAR, spec: SPEC }, LATER)).toEqual({
      par: "2026-09-02T08:00:00.000Z",
      led: "2026-09-03T08:00:00.000Z",
      spec: null,
    });
  });

  it("leaves every block of the newest approval in force", () => {
    expect(supersededBlocks({ par: PAR, spec: SPEC }, [])).toEqual({ par: null, spec: null });
  });
});

describe("blocksInForce", () => {
  it("keeps only the blocks no later approval replaced", () => {
    const calibration = {
      blocks: { par: { coefficients: { slope: 0.96 } }, spec: { coefficients: { gain: 2 } } },
      blockSupersededAt: { par: "2026-09-02T08:00:00.000Z", spec: null },
    };

    expect(blocksInForce(calibration)).toEqual({ spec: { coefficients: { gain: 2 } } });
  });
});
