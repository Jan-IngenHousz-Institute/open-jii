"use client";

import { useCalibrationRigDeclarations } from "@/hooks/iot/useCalibrationRigDeclarations/useCalibrationRigDeclarations";

import { rigDeclarationRefs } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  CalibrationDefinitionVersion,
  CalibrationFamily,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

import { CalibrationFitCell } from "./calibration-fit-cell";
import { CalibrationRigStrip } from "./calibration-rig-strip";
import { CalibrationSeriesSeam } from "./calibration-series-seam";
import { CalibrationStage } from "./calibration-stage";
import { CalibrationStepsEditor } from "./calibration-steps-editor";
import { describePhase, phaseSummary } from "./procedure-summary";
import { producedSeries } from "./produced-series";

interface CalibrationVersionStagesProps {
  version: CalibrationDefinitionVersion;
  family: CalibrationFamily;
}

// Never called: every stage below is rendered with canEdit off.
const keepReleased = () => undefined;

/** The four stages of the calibration page, read from a released version rather than the draft. */
export function CalibrationVersionStages({ version, family }: CalibrationVersionStagesProps) {
  const { t } = useTranslation("iot");

  const procedure = version.captureProcedure;
  const named = useCalibrationRigDeclarations(
    version.definitionId,
    rigDeclarationRefs(procedure).map(({ declaration }) => declaration),
  );
  const captured = producedSeries(procedure, "steps");
  const capture = phaseSummary(procedure, "steps");
  const verify = phaseSummary(procedure, "verify");

  return (
    <div className="space-y-6">
      <CalibrationStage index={1} title={t("iot.calibration.detail.rig")}>
        <CalibrationRigStrip
          procedure={procedure}
          family={family}
          offered={[]}
          declared={named.declarations}
          canEdit={false}
          onChange={keepReleased}
        />
      </CalibrationStage>

      <CalibrationStage
        index={2}
        title={t("iot.calibration.detail.steps")}
        summary={describePhase(capture, t)}
      >
        <CalibrationStepsEditor
          procedure={procedure}
          phase="steps"
          family={family}
          declared={named.declarations}
          canEdit={false}
          onChange={keepReleased}
        />
        <CalibrationSeriesSeam series={captured} />
      </CalibrationStage>

      <CalibrationStage index={3} title={t("iot.calibration.detail.script")}>
        <CalibrationFitCell
          script={version.script}
          outputSchema={version.outputSchema}
          series={captured}
          family={family}
          canEdit={false}
          onScriptChange={keepReleased}
          onSchemaChange={keepReleased}
        />
      </CalibrationStage>

      <CalibrationStage
        index={4}
        title={t("iot.calibration.detail.verify")}
        note={t("iot.calibration.detail.verifyOptional")}
        summary={verify.steps === 0 ? undefined : describePhase(verify, t)}
      >
        <CalibrationStepsEditor
          procedure={procedure}
          phase="verify"
          family={family}
          declared={named.declarations}
          canEdit={false}
          onChange={keepReleased}
        />
      </CalibrationStage>
    </div>
  );
}
