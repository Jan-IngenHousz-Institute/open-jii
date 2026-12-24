"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";

import type {
  RecordedBenchInstrument,
  RecordedBenchInstrumentList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n/client";

/** Each role of the bench as the run recorded it, with the line its unit answered. */
export function CalibrationRunInstruments({
  instruments,
}: {
  instruments: RecordedBenchInstrumentList;
}) {
  const { t } = useTranslation("iot");

  function renderAnswer(instrument: RecordedBenchInstrument) {
    if (!instrument.connected) {
      return (
        <span className="text-muted-foreground">{t("iot.calibration.run.instrumentMissing")}</span>
      );
    }

    // A declared instrument's model is an internal id, so the revision it ran names it instead.
    const name =
      instrument.declaration === undefined
        ? instrument.model
        : t("iot.calibration.run.instrumentRevision", {
            revision: instrument.declaration.revision,
          });

    return (
      <>
        <span className="block">{name}</span>
        <span className="block whitespace-pre-wrap break-all font-mono text-xs">
          {instrument.identityLine}
        </span>
        {instrument.serial !== undefined && (
          <span className="text-muted-foreground block text-xs">
            {t("iot.calibration.run.instrumentSerial", { serial: instrument.serial })}
          </span>
        )}
        {instrument.acceptedByOperator && (
          <span className="text-muted-foreground block text-xs">
            {t("iot.calibration.run.instrumentAccepted")}
          </span>
        )}
      </>
    );
  }

  function renderInstrument(instrument: RecordedBenchInstrument) {
    return (
      <div key={instrument.role} className="contents">
        <dt className="text-muted-foreground break-all">{instrument.role}</dt>
        <dd className="space-y-0.5">{renderAnswer(instrument)}</dd>
      </div>
    );
  }

  return (
    <PanelCard title={t("iot.calibration.run.benchInstruments")}>
      <dl className="grid grid-cols-[fit-content(40%)_1fr] gap-x-4 gap-y-2 text-sm">
        {instruments.map(renderInstrument)}
      </dl>
    </PanelCard>
  );
}
