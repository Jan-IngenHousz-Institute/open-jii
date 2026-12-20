"use client";

import type { StoredConfigurationRead } from "@/hooks/iot/useAmbitStoredConfiguration/useAmbitStoredConfiguration";
import { Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";

interface CalibrationStoredConfigurationProps {
  read: StoredConfigurationRead;
  onRetry: () => void;
}

/** The restart that puts an Ambit's stored configuration on record, and how it ended. */
export function CalibrationStoredConfiguration({
  read,
  onRetry,
}: CalibrationStoredConfigurationProps) {
  const { t } = useTranslation("iot");

  switch (read.kind) {
    case "notNeeded":
      return null;
    case "reading":
      return (
        <Alert role="status">
          <AlertDescription className="flex items-start gap-2">
            <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />
            {t("iot.calibration.connect.restartReading")}
          </AlertDescription>
        </Alert>
      );
    case "read":
      return (
        <Alert>
          <AlertDescription>
            {read.state.isComplete
              ? t("iot.calibration.connect.restartRead")
              : t("iot.calibration.connect.restartIncomplete")}
          </AlertDescription>
        </Alert>
      );
    case "failed":
      return (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <span className="block">
              {t("iot.calibration.connect.restartFailed", { message: read.message })}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {t("iot.calibration.connect.restartRetry")}
            </Button>
          </AlertDescription>
        </Alert>
      );
  }
}
