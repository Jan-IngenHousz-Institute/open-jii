"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";

import type { StepReason } from "./session-unit";

/** Why a unit's step failed, read from its row so the operator can decide whether to try it again. */
export function CalibrationStepReason({ reason }: { reason: StepReason }) {
  if (reason.source === "platform") {
    return (
      <p className="text-muted-foreground text-xs">
        <ApiErrorDetail error={reason.error} />
      </p>
    );
  }

  return (
    <p className="text-muted-foreground text-xs">
      {reason.headline}
      {reason.detail !== undefined && (
        <span className="mt-1 block break-words font-mono">{reason.detail}</span>
      )}
    </p>
  );
}
