"use client";

import { RotateCw } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface UnitLookupFailedProps {
  /** What could not be asked, when it is not which device the unit is. */
  message?: string;
  onRetry: () => void;
}

/** Nothing is claimed about a unit the platform could not be asked about, so it is asked again. */
export function UnitLookupFailed({ message, onRetry }: UnitLookupFailedProps) {
  const { t } = useTranslation("iot");

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm">{message ?? t("iot.devices.unitLookup.failed")}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        <RotateCw className="mr-2 size-4" aria-hidden />
        {t("iot.devices.unitLookup.retry")}
      </Button>
    </div>
  );
}
