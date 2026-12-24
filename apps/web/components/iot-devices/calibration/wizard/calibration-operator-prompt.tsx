"use client";

import type { OperatorRequest } from "@/hooks/iot/useCalibrationOperator/useCalibrationOperator";

import { CalibrationAnswerPrompt } from "./calibration-answer-prompt";
import { CalibrationNameConfirm } from "./calibration-name-confirm";
import { CalibrationReadingConfirm } from "./calibration-reading-confirm";

/**
 * One request at a time; the interpreter is waiting on it. Set apart from the progress
 * around it, because it is the only thing on the step that will not proceed by itself.
 */
export function CalibrationOperatorPrompt({ request }: { request: OperatorRequest }) {
  function renderRequest() {
    switch (request.kind) {
      case "confirmReading":
        return <CalibrationReadingConfirm request={request} />;
      case "confirmName":
        return <CalibrationNameConfirm request={request} />;
      default:
        return <CalibrationAnswerPrompt request={request} />;
    }
  }

  // Built like the session rail beside it, border and fill, but a stronger fill: both are
  // panels, and this is the one the run is waiting on.
  return <div className="bg-muted/60 rounded-md border p-4">{renderRequest()}</div>;
}
