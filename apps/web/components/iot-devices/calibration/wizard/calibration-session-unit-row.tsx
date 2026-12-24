"use client";

import { CheckCircle2, CircleDashed, CircleMinus, XCircle } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { cva } from "@repo/ui/lib/utils";

import { CalibrationStepReason } from "./calibration-step-reason";
import { SESSION_STEPS } from "./session-unit";
import type { SessionStep, SessionUnit, StepOutcome } from "./session-unit";

const outcomeVariants = cva("inline-flex items-center gap-1 text-xs", {
  variants: {
    status: {
      done: "text-status-active",
      already: "text-muted-foreground",
      skipped: "text-muted-foreground",
      failed: "text-destructive",
    },
  },
});

const GLYPHS = {
  done: CheckCircle2,
  already: CircleDashed,
  skipped: CircleMinus,
  failed: XCircle,
} as const;

interface ReachedStep {
  step: SessionStep;
  outcome: StepOutcome;
}

/** One unit of the tray with each step it reached, and why the one that failed did. */
export function CalibrationSessionUnitRow({ unit }: { unit: SessionUnit }) {
  const { t } = useTranslation("iot");

  const reached = SESSION_STEPS.flatMap((step): ReachedStep[] => {
    const outcome = unit.steps[step];
    return outcome === undefined ? [] : [{ step, outcome }];
  });
  const outcomes = reached.map(({ outcome }) => outcome);
  // A failure or a skip says why; a step whose work was already in place may say how the bench knew.
  const explained =
    outcomes.find((outcome) => outcome.status === "failed") ??
    outcomes.find((outcome) => outcome.status === "skipped") ??
    outcomes.find((outcome) => outcome.status === "already" && outcome.reason !== undefined);
  const reason = explained?.status === "done" ? undefined : explained?.reason;

  function labelOf({ step, outcome }: ReachedStep) {
    const isFitFailed = outcome.status === "failed" && outcome.reason.source === "fit";
    return isFitFailed
      ? t("iot.calibration.sitting.step.recorded.fitFailed")
      : t(`iot.calibration.sitting.step.${step}.${outcome.status}`);
  }

  function renderStep(reachedStep: ReachedStep) {
    const { step, outcome } = reachedStep;
    const Glyph = GLYPHS[outcome.status];

    return (
      <li key={step} className={outcomeVariants({ status: outcome.status })}>
        <Glyph className="size-3.5 shrink-0" aria-hidden />
        {labelOf(reachedStep)}
      </li>
    );
  }

  return (
    <li className="space-y-1">
      <p className="truncate font-mono text-xs">{unit.deviceName ?? unit.serial}</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">{reached.map(renderStep)}</ul>
      {reason !== undefined && <CalibrationStepReason reason={reason} />}
    </li>
  );
}
