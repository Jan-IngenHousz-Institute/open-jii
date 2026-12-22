"use client";

import { Users } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription, AlertTitle } from "@repo/ui/components/alert";

import { CalibrationStepReason } from "./calibration-step-reason";
import type { SessionUnit } from "./session-unit";

interface CalibrationSittingNotJoinedProps {
  units: SessionUnit[];
  groupName: string | null;
}

/** The units of the tray that could not join its group, each with why. */
export function CalibrationSittingNotJoined({
  units,
  groupName,
}: CalibrationSittingNotJoinedProps) {
  const { t } = useTranslation("iot");

  function renderUnit(unit: SessionUnit) {
    return (
      <li key={unit.turn} className="space-y-0.5">
        <p className="font-mono text-xs">{unit.deviceName ?? unit.serial}</p>
        {unit.joined?.status === "failed" && <CalibrationStepReason reason={unit.joined.reason} />}
      </li>
    );
  }

  return (
    <Alert>
      <Users className="size-4" aria-hidden />
      <AlertTitle>
        {groupName === null
          ? t("iot.calibration.sitting.notJoined.titleUnnamed")
          : t("iot.calibration.sitting.notJoined.title", { group: groupName })}
      </AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{t("iot.calibration.sitting.notJoined.hint")}</p>
        <ul aria-label={t("iot.calibration.sitting.notJoined.listLabel")} className="space-y-2">
          {units.map(renderUnit)}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
