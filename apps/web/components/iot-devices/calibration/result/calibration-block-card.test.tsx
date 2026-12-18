import { render, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import type { CalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationBlockCard } from "./calibration-block-card";
import type { PreviousCoefficients } from "./calibration-block-card";

// Every sentence prints its values, so a caution can be read for both of its numbers.
vi.mock("@repo/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      [key, ...Object.values(options ?? {}).map(String)].join(":"),
  }),
}));

vi.mock("./calibration-block-chart", () => ({
  CalibrationBlockChart: () => <div data-testid="block-chart" />,
}));

function renderCard(block: CalibrationBlock, previous: PreviousCoefficients | null = null) {
  render(<CalibrationBlockCard name="par" block={block} previous={previous} />);
}

function failedWith(quality: Record<string, unknown>): CalibrationBlock {
  return {
    status: "computed",
    coefficients: { slope: 24.5 },
    quality: { passed: false, ...quality },
  };
}

describe("CalibrationBlockCard", () => {
  it("shows a coded reason as its sentence with the value it found", () => {
    renderCard(
      failedWith({
        reasons: ["slope 24.5 must be finite and within [0.1, 10.0]"],
        reason_codes: [
          {
            code: "FIT_COEFFICIENT_OUT_OF_RANGE",
            values: { coefficient: "slope", value: 24.5, min: 0.1, max: 10 },
          },
        ],
      }),
    );

    expect(
      screen.getByText("errors.reason.FIT_COEFFICIENT_OUT_OF_RANGE:slope:24.5:0.1:10"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/must be finite and within/)).toBeNull();
  });

  it("shows a plain-text reason as written", () => {
    renderCard(failedWith({ reasons: ["dark fixture was not confirmed"] }));

    expect(screen.getByText("dark fixture was not confirmed")).toBeInTheDocument();
  });

  it("shows a reason whose code it does not know as written", () => {
    renderCard(
      failedWith({
        reasons: ["drift above 3 percent"],
        reason_codes: [{ code: "DRIFT_TOO_HIGH", values: { value: 3 } }],
      }),
    );

    expect(screen.getByText("drift above 3 percent")).toBeInTheDocument();
  });

  it("shows a caution with both values when a coefficient moved more than 20 percent", () => {
    renderCard(
      { status: "computed", coefficients: { slope: 1.2 } },
      { coefficients: { slope: 0.96 }, source: "platform" },
    );

    expect(screen.getByText("iot.calibration.review.caution:0.96:1.2")).toBeInTheDocument();
  });

  it("shows no caution for a move of 20 percent or less", () => {
    renderCard(
      { status: "computed", coefficients: { slope: 1.1 } },
      { coefficients: { slope: 0.96 }, source: "platform" },
    );

    expect(screen.queryByText(/iot.calibration.review.caution/)).toBeNull();
  });

  it("compares a list value by value", () => {
    renderCard(
      { status: "computed", coefficients: { channels: [100, 260, 300, 500] } },
      { coefficients: { channels: [100, 200, 290, 300] }, source: "platform" },
    );

    expect(screen.getByText("iot.calibration.review.cautionEntry:200:260:1")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.review.cautionEntry:300:500:3")).toBeInTheDocument();
    expect(screen.queryByText(/cautionEntry:290/)).toBeNull();
  });

  it("names the unit as the source when the earlier values are what it held", () => {
    renderCard(
      { status: "computed", coefficients: { slope: 0.96 } },
      { coefficients: { slope: 0.91 }, source: "unit" },
    );

    expect(screen.getByText("iot.calibration.review.previousFromUnit")).toBeInTheDocument();
    expect(screen.getByText("0.91")).toBeInTheDocument();
  });
});
