"use client";

import { ChevronRight } from "lucide-react";

import type { DeviceExchange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

/** One command as it went to the unit, with what the unit printed back or why it failed. */
export function CalibrationDeviceExchange({ exchange }: { exchange: DeviceExchange }) {
  const { t } = useTranslation("iot");

  const isSilent = exchange.reply === null && exchange.error === undefined;

  return (
    <li className="space-y-0.5">
      <p className="flex items-center gap-1 font-medium">
        <ChevronRight className="size-3 shrink-0" aria-hidden />
        <span className="break-all">{exchange.command}</span>
      </p>
      {exchange.reply !== null && (
        <pre className="whitespace-pre-wrap break-all">{exchange.reply}</pre>
      )}
      {isSilent && (
        <p className="text-muted-foreground font-sans italic">
          {t("iot.calibration.run.exchangeNoReply")}
        </p>
      )}
      {exchange.error !== undefined && (
        <p className="text-destructive whitespace-pre-wrap break-all">{exchange.error}</p>
      )}
      {exchange.cut === true && (
        <p className="text-muted-foreground font-sans">{t("iot.calibration.run.exchangeCut")}</p>
      )}
    </li>
  );
}
