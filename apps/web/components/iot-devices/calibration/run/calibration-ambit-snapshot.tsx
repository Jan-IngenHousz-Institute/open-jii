"use client";

import type { ReactNode } from "react";

import type { AmbitDeviceState } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

interface CalibrationAmbitSnapshotProps {
  title: string;
  state: AmbitDeviceState;
}

type Field = [label: string, value: ReactNode];

function joined(values: number[]): string {
  return values.join(", ");
}

/** An Ambit's stored configuration at one moment, field by field, as the unit printed it. */
export function CalibrationAmbitSnapshot({ title, state }: CalibrationAmbitSnapshotProps) {
  const { t } = useTranslation("iot");

  const coefficients = Object.entries(state.coefficients);
  const actinicCurve = Object.entries(state.actinicCurve ?? {});
  const spectral = state.spectralCalibration;

  function renderNotPrinted() {
    return (
      <span className="text-muted-foreground">{t("iot.calibration.run.ambitNotPrinted")}</span>
    );
  }

  function renderLine([key, value]: [string, number | number[]]) {
    return (
      <span key={key} className="block">
        {key} {typeof value === "number" ? value : joined(value)}
      </span>
    );
  }

  function renderCurvePoint([setting, count]: [string, number]) {
    return <span key={setting} className="block">{`${setting}: ${count}`}</span>;
  }

  function firmwareBuild(): ReactNode {
    if (state.firmwareVersion === undefined) return renderNotPrinted();
    if (state.firmwareDate === undefined) return state.firmwareVersion;
    return t("iot.calibration.run.ambitFirmwareBuilt", {
      version: state.firmwareVersion,
      date: state.firmwareDate,
    });
  }

  // Only `get_spec_cal` prints it, and firmware older than the command cannot.
  function spectralCalibration(): ReactNode {
    if (spectral === undefined) {
      return (
        <span className="text-muted-foreground">
          {t("iot.calibration.run.ambitSpectralUnread")}
        </span>
      );
    }
    if (!spectral.reported) {
      return (
        <span className="text-muted-foreground">
          {t("iot.calibration.run.ambitSpectralNotReported")}
        </span>
      );
    }
    return Object.entries(spectral.values).map(renderLine);
  }

  const fields: Field[] = [
    [t("iot.calibration.run.ambitMac"), state.mac ?? renderNotPrinted()],
    [t("iot.calibration.run.ambitFirmware"), firmwareBuild()],
    [t("iot.calibration.run.ambitName"), state.name ?? renderNotPrinted()],
    [
      t("iot.calibration.run.ambitCoefficients"),
      coefficients.length > 0 ? coefficients.map(renderLine) : renderNotPrinted(),
    ],
    [
      t("iot.calibration.run.ambitMlx"),
      state.mlxCoefficients === undefined ? renderNotPrinted() : joined(state.mlxCoefficients),
    ],
    [
      t("iot.calibration.run.ambitActinicCurve"),
      actinicCurve.length > 0 ? actinicCurve.map(renderCurvePoint) : renderNotPrinted(),
    ],
    [
      t("iot.calibration.run.ambitBaseline"),
      state.baseline === undefined ? renderNotPrinted() : joined(state.baseline),
    ],
    [t("iot.calibration.run.ambitSpectral"), spectralCalibration()],
  ];

  function renderField([label, value]: Field) {
    return (
      <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="break-all font-mono text-xs">{value}</dd>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <p className="text-muted-foreground text-xs font-medium uppercase tracking-wide">{title}</p>
      {!state.isComplete && (
        <p className="text-destructive text-xs">{t("iot.calibration.run.ambitIncomplete")}</p>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        {fields.map(renderField)}
      </dl>
    </div>
  );
}
