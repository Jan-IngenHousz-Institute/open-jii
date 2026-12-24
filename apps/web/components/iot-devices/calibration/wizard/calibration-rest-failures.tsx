"use client";

import type { RestFailure } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";

import { useTranslation } from "@repo/i18n";

interface CalibrationRestFailuresProps {
  failures: readonly RestFailure[];
}

/** What did not go back to rest: first the lights to switch off by hand, then what each port said. */
export function CalibrationRestFailures({ failures }: CalibrationRestFailuresProps) {
  const { t } = useTranslation("iot");

  function renderFailure({ name, mayStillBeOn, message }: RestFailure) {
    return (
      <span key={name} className="mt-1 block">
        {mayStillBeOn && t("iot.calibration.capture.mayStillBeOn", { name })}
        {message !== undefined && (
          <span className="block font-mono text-xs">{`${name}: ${message}`}</span>
        )}
      </span>
    );
  }

  return <>{failures.map(renderFailure)}</>;
}
