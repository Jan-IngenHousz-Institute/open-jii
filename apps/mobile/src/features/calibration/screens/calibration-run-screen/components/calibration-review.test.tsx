import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";

import type { CalibrationRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationReview } from "./calibration-review";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/features/calibration/hooks/use-refusal-sentence", () => ({
  useRefusalSentence: () => (refusal: { kind: string }) => `refusal ${refusal.kind}`,
}));

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: "55555555-5555-4555-8555-555555555555",
  definitionVersion: 1,
  definitionVersionId: "66666666-6666-4666-8666-666666666666",
  deviceId: "11111111-1111-4111-8111-111111111111",
  requestedBy: "22222222-2222-4222-8222-222222222222",
  unitName: null,
  sittingId: null,
  inputSource: "bench_wizard",
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 } } },
  skippedSeries: null,
  instruments: null,
  preInfo: null,
  postInfo: null,
  firmwareVersion: "1.4.0",
  errorMessage: null,
  reviewedBy: null,
  reviewedAt: null,
  finishedAt: "2026-12-01T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function renderReview(decisionFailure: CalibrationRefusal | null) {
  const onApprove = vi.fn();
  render(
    <CalibrationReview
      run={RUN}
      active={null}
      isDeciding={false}
      decisionFailure={decisionFailure}
      onApprove={onApprove}
      onReject={vi.fn()}
    />,
  );
  return { onApprove };
}

describe("CalibrationReview", () => {
  it("says why a decision did not arrive, and still takes it", () => {
    const { onApprove } = renderReview({ kind: "unreachable" });

    expect(screen.getByText("refusal unreachable")).toBeTruthy();
    fireEvent.press(screen.getByText("review.approve"));

    expect(onApprove).toHaveBeenCalledWith(RUN.id);
  });

  it("says nothing of a failure before a decision was sent", () => {
    renderReview(null);

    expect(screen.queryByText(/^refusal/)).toBeNull();
  });
});
