"use client";

import type { UnitStorage } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { IdentificationRefusal } from "@/hooks/iot/useBenchIdentification/bench-identification";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { Cpu, Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import type { SerialPort } from "@repo/iot/transport/web";
import { Button } from "@repo/ui/components/button";

/** A unit that answered nothing on its port, as its read in the bootloader went. */
export type BootRead =
  | { status: "reading" }
  | {
      status: "read";
      port: SerialPort;
      mac: string;
      /** The version it named once it was reset, which only an Ambyte is asked for. */
      reported: string | undefined;
      storage: UnitStorage;
    }
  | { status: "refused"; port: SerialPort; refusal: IdentificationRefusal };

interface CalibrationSittingBootReadProps {
  read: BootRead | null;
  onRead: () => void;
}

/** Offers to read a silent unit's chip in its bootloader, so it is known by its MAC. */
export function CalibrationSittingBootRead({ read, onRead }: CalibrationSittingBootReadProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  if (read?.status === "reading") {
    return (
      <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t("iot.calibration.sitting.boot.reading")}
      </p>
    );
  }

  if (read?.status === "read") {
    return (
      <p className="text-sm">{t("iot.calibration.sitting.boot.identified", { mac: read.mac })}</p>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <p className="text-sm">{t("iot.calibration.sitting.boot.silent")}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRead}>
        <Cpu className="mr-2 size-4" aria-hidden />
        {t("iot.calibration.sitting.boot.read")}
      </Button>
      {read?.status === "refused" && (
        <p role="alert" className="text-destructive text-sm">
          {describeReason(read.refusal.code, read.refusal.values, t, locale) ?? read.refusal.code}
        </p>
      )}
    </div>
  );
}
