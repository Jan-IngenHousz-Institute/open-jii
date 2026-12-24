"use client";

import { useLocale } from "@/hooks/useLocale";
import { ExternalLink } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";

import { CalibrationUnitRefusalText } from "./calibration-unit-refusal-text";
import type { UnitRefusal } from "./unit-admission";

interface CalibrationUnitRefusalProps {
  refusal: UnitRefusal;
  isWrite?: boolean;
}

/** The refusal where the unit is, with the way to a bench reference's mark for who may remove it. */
export function CalibrationUnitRefusal({ refusal, isWrite }: CalibrationUnitRefusalProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const markedDeviceId =
    refusal.kind === "benchReference" && refusal.mayUnmark ? refusal.deviceId : null;

  return (
    <Alert variant="destructive">
      <AlertDescription>
        <CalibrationUnitRefusalText refusal={refusal} isWrite={isWrite} />
        {/* A new tab, so the bench keeps its ports while the mark is removed. */}
        {markedDeviceId !== null && (
          <a
            href={`/${locale}/platform/devices/${markedDeviceId}`}
            target="_blank"
            rel="noreferrer"
            className="mt-2 flex items-center font-medium underline underline-offset-4"
          >
            {t("iot.devices.flashUnit.openDevice")}
            <ExternalLink className="ml-1 size-3" aria-hidden />
          </a>
        )}
      </AlertDescription>
    </Alert>
  );
}
