"use client";

import { formatList } from "@/components/calibrations/format-list";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useLocale } from "@/hooks/useLocale";
import type { ApiErrorText } from "@/util/apiError";

import type {
  CalibrationRunPayload,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { blocksInForce } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { reportedSerialOf } from "@repo/api/domains/iot/iot.schema";
import type { UnitIdentity } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";
import type { ProcedureProgress } from "@repo/iot";
import { Alert, AlertDescription } from "@repo/ui/components/alert";

import { CalibrationSeriesTable } from "../result/calibration-series-table";
import { CalibrationCaptureProgress } from "./calibration-capture-progress";
import { CalibrationUnitRefusal } from "./calibration-unit-refusal";
import { CalibrationWriteBlock } from "./calibration-write-block";
import type { WriteResult } from "./calibration-write-block";
import type { UnitRefusal } from "./unit-admission";
import type { CheckFailure } from "./unit-run";

type SerialLineKey = "iot.calibration.write.registeredAs" | "iot.calibration.write.unitReports";

interface CalibrationWriteStepProps {
  applied: DeviceCalibration;
  canWrite: boolean;
  results: Record<string, WriteResult> | null;
  /** The unit may hold a block in part until a write of it has been verified. */
  mayHoldPart: boolean;
  /** Another write may get further, whether or not the last one left anything on the unit. */
  canWriteAgain: boolean;
  error: string | null;
  /** The write reached the device; recording it did not. The two are separate failures. */
  reportError: ApiErrorText | null;
  /** What became of blocks the session wrote and a later approval replaced, already in words. */
  replacedSince?: string | null;
  /** Blocks a later approval replaced with nothing of them on the unit, so none is written. */
  leftOut: string[];
  isDisconnected: boolean;
  /** The serial the calibration's device is registered as. */
  registeredSerial: string | undefined;
  /** The unit on the port, held against the registered serial. */
  unit: UnitIdentity | undefined;
  /** Why the unit on the port cannot take these coefficients. */
  refusal: UnitRefusal | null;
  /** The unit was asked for its serial while its port opened, and did not say. */
  isSerialUnanswered?: boolean;
  /** The unit did not answer INFO, which its firmware does from a release on. */
  namesSerialFirmware?: boolean;
  verifyEvents: ProcedureProgress[];
  isVerifying: boolean;
  verification: CalibrationRunPayload | null;
  checkFailure: CheckFailure | null;
}

/** Approval alone changes nothing on the hardware; this step does. The write itself is the wizard's action. */
export function CalibrationWriteStep({
  applied,
  canWrite,
  results,
  mayHoldPart,
  canWriteAgain,
  error,
  reportError,
  replacedSince = null,
  leftOut,
  isDisconnected,
  registeredSerial,
  unit,
  refusal,
  isSerialUnanswered = false,
  namesSerialFirmware = false,
  verifyEvents,
  isVerifying,
  verification,
  checkFailure,
}: CalibrationWriteStepProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const inForce = blocksInForce(applied);
  // A block replaced since its write keeps the result that write had.
  const blocks = Object.entries(applied.blocks).filter(
    ([name]) => name in inForce || name in (results ?? {}),
  );
  // A unit that can be written again is still named, so the operator sees where the next one goes.
  const isWriteInView = results === null || canWriteAgain;
  const hasVerification = verification !== null && Object.keys(verification).length > 0;
  const missingSerial = isSerialUnanswered
    ? t("iot.calibration.write.serialUnanswered")
    : t("iot.calibration.write.unitReportsNone");
  const showsCheck =
    isVerifying || verifyEvents.length > 0 || hasVerification || checkFailure !== null;

  // Every block that is about to go to the device, then what became of each one.
  function renderBlock([name, block]: (typeof blocks)[number]) {
    return <CalibrationWriteBlock key={name} name={name} block={block} result={results?.[name]} />;
  }

  function renderSeries([series, rows]: [string, CalibrationRunPayload[string]]) {
    return <CalibrationSeriesTable key={series} series={series} rows={rows} />;
  }

  function renderSerialLine(i18nKey: SerialLineKey, serial: string) {
    return (
      <p>
        <Trans
          t={t}
          i18nKey={i18nKey}
          values={{ serial }}
          components={{ serial: <span className="font-mono">{serial}</span> }}
        />
      </p>
    );
  }

  // Coefficients go to whatever is on the port, so the step names both serials.
  function renderUnit() {
    if (unit === undefined) return null;
    const reported = reportedSerialOf(unit);

    return (
      <section className="space-y-2">
        <div className="text-muted-foreground space-y-1 text-sm">
          {registeredSerial !== undefined &&
            renderSerialLine("iot.calibration.write.registeredAs", registeredSerial)}
          {reported === undefined ? (
            <p>{missingSerial}</p>
          ) : (
            renderSerialLine("iot.calibration.write.unitReports", reported)
          )}
          {reported === undefined && namesSerialFirmware && (
            <p>{t("iot.calibration.write.ambitSerialFirmware")}</p>
          )}
          {unit.kind === "uncomparable" && <p>{t("iot.calibration.write.uncomparable")}</p>}
        </div>
        {refusal !== null && <CalibrationUnitRefusal refusal={refusal} isWrite />}
      </section>
    );
  }

  function renderCheck() {
    if (!showsCheck) return null;
    return (
      <section className="space-y-3">
        <h3 className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
          {t("iot.calibration.write.verifyHeading")}
        </h3>
        {isVerifying && (
          <p className="text-muted-foreground text-sm">{t("iot.calibration.write.verifying")}</p>
        )}
        <CalibrationCaptureProgress events={verifyEvents} isRunning={isVerifying} />
        {checkFailure !== null && (
          <Alert variant="destructive">
            <AlertDescription>
              {t(`iot.calibration.write.checkEnded.${checkFailure.end}`)}
              {checkFailure.detail !== undefined && <ApiErrorDetail error={checkFailure.detail} />}
            </AlertDescription>
          </Alert>
        )}
        {hasVerification && (
          <div className="space-y-3">{Object.entries(verification).map(renderSeries)}</div>
        )}
      </section>
    );
  }

  if (!canWrite) {
    return (
      <Alert>
        <AlertDescription>{t("iot.calibration.write.unsupported")}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {error !== null && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {isDisconnected && isWriteInView && (
        <Alert variant="destructive">
          <AlertDescription>{t("iot.calibration.write.disconnected")}</AlertDescription>
        </Alert>
      )}
      {isWriteInView && renderUnit()}
      {reportError !== null && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("iot.calibration.write.reportFailed")}
            <ApiErrorDetail error={reportError} />
          </AlertDescription>
        </Alert>
      )}
      {replacedSince !== null && (
        <Alert variant="destructive">
          <AlertDescription>{replacedSince}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 md:grid-cols-2">{blocks.map(renderBlock)}</div>
      {leftOut.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {t("iot.calibration.write.replaced", {
            count: leftOut.length,
            blocks: formatList(locale, leftOut),
          })}
        </p>
      )}
      {mayHoldPart && (
        <Alert variant="destructive">
          <AlertDescription>{t("iot.calibration.write.partial")}</AlertDescription>
        </Alert>
      )}
      {renderCheck()}
    </div>
  );
}
