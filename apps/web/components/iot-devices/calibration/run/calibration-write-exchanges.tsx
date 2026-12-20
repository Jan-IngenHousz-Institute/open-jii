"use client";

import type { DeviceExchange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

import { CalibrationDeviceExchange } from "./calibration-device-exchange";

interface CalibrationWriteExchangesProps {
  block: string;
  /** Undefined when the write was recorded before reports kept the commands. */
  exchanges: DeviceExchange[] | undefined;
}

/** What one block sent the unit and what came back, in the order it crossed the wire. */
export function CalibrationWriteExchanges({ block, exchanges }: CalibrationWriteExchangesProps) {
  const { t } = useTranslation("iot");

  // Not recorded and none sent are different facts, so they read differently.
  if (exchanges === undefined) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("iot.calibration.run.exchangesUnrecorded")}
      </p>
    );
  }
  if (exchanges.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">{t("iot.calibration.run.exchangesNone")}</p>
    );
  }

  function renderExchange(exchange: DeviceExchange, position: number) {
    return <CalibrationDeviceExchange key={position} exchange={exchange} />;
  }

  // An Ambit's read-back is its whole boot dump, so the transcript scrolls inside a bound.
  return (
    <ol
      aria-label={t("iot.calibration.run.exchangesTitle", { block })}
      className="bg-muted/30 max-h-64 space-y-2 overflow-auto rounded border p-2 font-mono text-xs"
    >
      {exchanges.map(renderExchange)}
    </ol>
  );
}
