"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import type { ApiErrorText } from "@/util/apiError";
import { CheckCircle2, Loader2, Plus } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";

/** A unit nobody registered, as the sitting registers it under the start card's name. */
export type SpotRegistration =
  | { status: "waiting"; serial: string }
  | { status: "registering" | "registered"; serial: string; name: string }
  | { status: "refused"; serial: string; name: string; error: ApiErrorText };

interface CalibrationSpotRegistrationProps {
  registration: SpotRegistration;
  /** Whether the start card names new units and says where they go, which registering needs. */
  isPrepared: boolean;
  onRegister: (serial: string) => void;
}

export function CalibrationSpotRegistration({
  registration,
  isPrepared,
  onRegister,
}: CalibrationSpotRegistrationProps) {
  const { t } = useTranslation("iot");

  function register() {
    onRegister(registration.serial);
  }

  switch (registration.status) {
    case "waiting":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
          <p className="text-sm">
            {t("iot.calibration.sitting.awaitingPrepare", { serial: registration.serial })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!isPrepared}
            onClick={register}
          >
            <Plus className="mr-2 size-4" aria-hidden />
            {t("iot.calibration.sitting.register")}
          </Button>
        </div>
      );
    case "registering":
      return (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t("iot.calibration.sitting.registering", {
            serial: registration.serial,
            name: registration.name,
          })}
        </p>
      );
    case "registered":
      return (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="text-status-active size-4 shrink-0" aria-hidden />
          {t("iot.calibration.sitting.registeredAs", {
            serial: registration.serial,
            name: registration.name,
          })}
        </p>
      );
    case "refused":
      return (
        <Alert variant="destructive">
          <AlertDescription className="space-y-3">
            <span className="block">
              {t("iot.calibration.sitting.registerFailed", {
                serial: registration.serial,
                name: registration.name,
              })}
              <ApiErrorDetail error={registration.error} />
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!isPrepared}
              onClick={register}
            >
              {t("iot.calibration.sitting.registerAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      );
  }
}
