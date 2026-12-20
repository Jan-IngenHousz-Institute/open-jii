"use client";

import type { OperatorRequest } from "@/hooks/iot/useCalibrationOperator/useCalibrationOperator";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

type NameRequest = Extract<OperatorRequest, { kind: "confirmName" }>;

/** The name about to go onto the unit, beside the one it holds. Nothing is written until it is confirmed. */
export function CalibrationNameConfirm({ request }: { request: NameRequest }) {
  const { t } = useTranslation("iot");
  const { change } = request;

  return (
    <div className="space-y-4" aria-live="polite">
      <p className="text-sm font-medium">{t("iot.calibration.prompt.confirmName")}</p>
      <dl className="bg-background grid max-w-sm grid-cols-[max-content_1fr] gap-x-6 gap-y-1 rounded-md border px-3 py-2 text-sm">
        <dt className="text-muted-foreground">{t("iot.calibration.prompt.nameCurrent")}</dt>
        <dd className="break-all font-mono">
          {change.current ?? (
            <span className="text-muted-foreground font-sans">
              {t("iot.calibration.prompt.nameNotReported")}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t("iot.calibration.prompt.nameNew")}</dt>
        <dd className="break-all font-mono">{change.name}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => request.resolve(true)}>
          {t("iot.calibration.prompt.writeName")}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => request.resolve(false)}>
          {t("iot.calibration.prompt.cancelName")}
        </Button>
      </div>
    </div>
  );
}
