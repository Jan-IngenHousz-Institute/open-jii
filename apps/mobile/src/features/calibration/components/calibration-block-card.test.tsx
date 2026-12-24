import { render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { CalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationBlockCard } from "./calibration-block-card";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

const FITTED: CalibrationBlock = { status: "computed", coefficients: { slope: 0.96 } };

function renderBlock(block: CalibrationBlock) {
  render(<CalibrationBlockCard name="par" block={block} />);
}

describe("CalibrationBlockCard", () => {
  it("sets a coefficient beside the one in force, or says none is", () => {
    const { rerender } = render(
      <CalibrationBlockCard name="par" block={FITTED} inForce={{ slope: 0.9 }} />,
    );
    expect(screen.getByText('review.inForce {"value":"0.9"}')).toBeTruthy();

    rerender(<CalibrationBlockCard name="par" block={FITTED} inForce={null} />);
    expect(screen.getByText("review.nothingInForce")).toBeTruthy();
  });

  it("says nothing of what was in force where that is not known", () => {
    renderBlock(FITTED);

    expect(screen.getByText("0.96")).toBeTruthy();
    expect(screen.queryByText(/^review\.(inForce|nothingInForce)/)).toBeNull();
  });

  it("claims no quality verdict for a block whose script judged nothing", () => {
    renderBlock({ status: "computed", coefficients: { slope: 0.96 } });

    expect(screen.getByText("review.block.computed")).toBeTruthy();
    expect(screen.queryByText("review.passed")).toBeNull();
    expect(screen.queryByText("review.failed")).toBeNull();
  });

  it("shows the verdict the script gave", () => {
    renderBlock({ status: "computed", coefficients: { slope: 0.96 }, quality: { passed: true } });
    expect(screen.getByText("review.passed")).toBeTruthy();
  });

  it("shows a failed verdict with its reasons", () => {
    renderBlock({
      status: "computed",
      coefficients: { slope: 0.96 },
      quality: { passed: false, reasons: ["r² below 0.97"] },
    });

    expect(screen.getByText("review.failed")).toBeTruthy();
    expect(screen.getByText("r² below 0.97")).toBeTruthy();
  });

  it("words a failed check from its code, once, however often the script wrote it", () => {
    const text = "R-squared 0.95 must be at least 0.99";
    renderBlock({
      status: "rejected",
      reason: text,
      quality: {
        passed: false,
        reasons: [text],
        reason_codes: [
          { code: "FIT_R2_BELOW_MIN", values: { value: 0.95, min: 0.99 }, reason: text },
        ],
      },
    });

    expect(screen.getByText('check.FIT_R2_BELOW_MIN {"value":"0.95","min":"0.99"}')).toBeTruthy();
    expect(screen.queryByText(text)).toBeNull();
  });

  it("shows a skipped block's status", () => {
    renderBlock({ status: "skipped", reason: "No dark reading" });

    expect(screen.getByText("review.block.skipped")).toBeTruthy();
  });
});
