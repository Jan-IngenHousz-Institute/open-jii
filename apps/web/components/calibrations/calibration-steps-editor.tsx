"use client";

import type { BenchInstrumentDeclarationRevision } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  CaptureProcedure,
  ProcedureStep,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

import { CalibrationAddStep } from "./calibration-add-step";
import { CalibrationStepLine } from "./calibration-step-line";
import type { ProcedurePhase, StepKind } from "./procedure-edits";
import {
  addStep,
  moveStep,
  newStep,
  phaseSteps,
  removeStep,
  replaceStep,
  takenSeries,
} from "./procedure-edits";
import { defaultRead } from "./read-columns";
import { readSources, setpointTargets } from "./rig-sources";
import { numericSetpoints } from "./setpoint-list";

interface CalibrationStepsEditorProps {
  procedure: CaptureProcedure;
  phase: ProcedurePhase;
  family: CalibrationFamily;
  /** The declared revisions the rig names, which set and answer what a built-in model would. */
  declared: readonly BenchInstrumentDeclarationRevision[];
  canEdit: boolean;
  onChange: (procedure: CaptureProcedure) => void;
}

/** Every name a step can hold comes from the rig above it; a typed one stalls at the bench. */
export function CalibrationStepsEditor({
  procedure,
  phase,
  family,
  declared,
  canEdit,
  onChange,
}: CalibrationStepsEditorProps) {
  const { t } = useTranslation("iot");

  const steps = phaseSteps(procedure, phase);
  const sources = readSources(procedure, family, declared);
  const targets = setpointTargets(procedure, family, declared);
  const series = takenSeries(procedure, phase);

  // A set step needs something to drive; a sweep can always ask the operator instead.
  const unavailable =
    targets.length === 0 ? { set: t("iot.calibration.procedure.nothingToDrive") } : {};

  function buildStep(kind: StepKind): ProcedureStep {
    const step = newStep(kind, series, defaultRead(sources, []));
    const target = targets.at(0);
    if (target === undefined) {
      return step;
    }

    // A step that drives something opens on a role that has setpoints, rather than on one
    // that has none. For a sweep that is also what puts its range and its ramp on screen.
    const setpoint = target.setpoints.at(0);
    if (step.kind === "set") {
      return { ...step, instrument: target.role, set: setpoint?.name ?? step.set };
    }
    if (step.kind === "sweep") {
      return {
        ...step,
        stimulus: {
          instrument: target.role,
          set: setpoint?.name ?? "",
          values: numericSetpoints(step.stimulus.values),
        },
      };
    }

    return step;
  }

  function renderStep(step: ProcedureStep, index: number) {
    return (
      <CalibrationStepLine
        // Positional, so editing a step does not remount it mid-keystroke.
        key={index}
        step={step}
        index={index}
        count={steps.length}
        sources={sources}
        targets={targets}
        takenSeries={series}
        canEdit={canEdit}
        onChange={(next) => onChange(replaceStep(procedure, phase, index, next))}
        onMove={(to) => onChange(moveStep(procedure, phase, index, to))}
        onRemove={() => onChange(removeStep(procedure, phase, index))}
      />
    );
  }

  if (steps.length === 0) {
    return canEdit ? (
      <CalibrationAddStep
        variant="bottom"
        unavailable={unavailable}
        onAdd={(kind) => onChange(addStep(procedure, phase, buildStep(kind)))}
      />
    ) : (
      <p className="text-muted-foreground text-sm">{t("iot.calibration.procedure.emptyPhase")}</p>
    );
  }

  return (
    <div className="space-y-2">
      <ol className="space-y-0.5">{steps.map(renderStep)}</ol>
      {canEdit && (
        <CalibrationAddStep
          variant="bottom"
          unavailable={unavailable}
          onAdd={(kind) => onChange(addStep(procedure, phase, buildStep(kind)))}
        />
      )}
    </div>
  );
}
