"use client";

import { RotateCcw } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription, AlertTitle } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";

interface FirmwareAmbyteHeldImageProps {
  retryLabel: string;
  canRetry: boolean;
  onRetry: () => void;
  onStartOver: () => void;
}

/** The settings image this page holds, written again on a retry without issuing anything. */
export function FirmwareAmbyteHeldImage({
  retryLabel,
  canRetry,
  onRetry,
  onStartOver,
}: FirmwareAmbyteHeldImageProps) {
  const { t } = useTranslation("iot");

  return (
    <div className="space-y-3">
      <Alert>
        <AlertTitle>{t("iot.devices.firmware.flash.ambyte.heldTitle")}</AlertTitle>
        <AlertDescription>{t("iot.devices.firmware.flash.ambyte.heldNote")}</AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={onRetry}
          disabled={!canRetry}
          className="h-auto min-h-9 max-w-full whitespace-normal text-left"
        >
          <RotateCcw className="mr-2 size-4" aria-hidden />
          {retryLabel}
        </Button>
        <Button variant="outline" onClick={onStartOver}>
          {t("iot.devices.firmware.flash.ambyte.startOver")}
        </Button>
      </div>
    </div>
  );
}
