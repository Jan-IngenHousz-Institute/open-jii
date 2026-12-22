"use client";

import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";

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
      failed: "text-destructive",
    },
  },
});

const GLYPHS = { done: CheckCircle2, already: CircleDashed, failed: XCircle } as const;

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
  const failed = reached.find(({ outcome }) => outcome.status === "failed")?.outcome;

  function renderStep({ step, outcome }: ReachedStep) {
    const Glyph = GLYPHS[outcome.status];

    return (
      <li key={step} className={outcomeVariants({ status: outcome.status })}>
        <Glyph className="size-3.5 shrink-0" aria-hidden />
        {t(`iot.calibration.sitting.step.${step}.${outcome.status}`)}
      </li>
    );
  }

  return (
    <li className="space-y-1">
      <p className="truncate font-mono text-xs">{unit.deviceName ?? unit.serial}</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">{reached.map(renderStep)}</ul>
      {failed?.status === "failed" && <CalibrationStepReason reason={failed.reason} />}
    </li>
  );
}
