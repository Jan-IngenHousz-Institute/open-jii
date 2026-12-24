"use client";

import { formatList } from "@/components/calibrations/format-list";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import type { UnitIdentity } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import { reportedSerialOf } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import { useLocale } from "@/hooks/useLocale";
import type { ApiErrorText } from "@/util/apiError";

import type {
  CalibrationRunPayload,
  CalibrationWriteResults,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { blocksInForce } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";
import type { ProcedureProgress } from "@repo/iot";
import { Alert, AlertDescription } from "@repo/ui/components/alert";

import { CalibrationSeriesTable } from "../result/calibration-series-table";
import { CalibrationCaptureProgress } from "./calibration-capture-progress";
import { CalibrationWriteBlock } from "./calibration-write-block";

/** Where asking a unit for its serial stands, for a unit whose handshake named none. */
export type SerialAsk = "asking" | "unanswered";

type SerialLineKey = "iot.calibration.write.registeredAs" | "iot.calibration.write.unitReports";

interface CalibrationWriteStepProps {
  applied: DeviceCalibration;
  canWrite: boolean;
  results: CalibrationWriteResults | null;
  error: string | null;
  /** The write reached the device; recording it did not. The two are separate failures. */
  reportError: ApiErrorText | null;
  isDisconnected: boolean;
  /** The serial the calibration's device is registered as. */
  registeredSerial: string | undefined;
  /** The unit on the port, held against the registered serial. */
  unit: UnitIdentity | undefined;
  serialAsk?: SerialAsk;
  /** The unit did not answer INFO, which its firmware does from a release on. */
  namesSerialFirmware?: boolean;
  verifyEvents: ProcedureProgress[];
  isVerifying: boolean;
  verification: CalibrationRunPayload | null;
  verificationError: string | null;
}

/** Approval alone changes nothing on the hardware; this step does. The write itself is the wizard's action. */
export function CalibrationWriteStep({
  applied,
  canWrite,
  results,
  error,
  reportError,
  isDisconnected,
  registeredSerial,
  unit,
  serialAsk,
  namesSerialFirmware = false,
  verifyEvents,
  isVerifying,
  verification,
  verificationError,
}: CalibrationWriteStepProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const blocks = Object.entries(blocksInForce(applied));
  const replaced = Object.keys(applied.blocks).filter(
    (name) => applied.blockSupersededAt[name] !== null,
  );
  // Nothing is rolled back, so an unconfirmed block can have reached the device
  // in part. The operator has to know before the unit goes back into service.
  const hasUnconfirmedBlock = Object.values(results ?? {}).some((result) => !result.verified);
  const hasVerification = verification !== null && Object.keys(verification).length > 0;
  const showsCheck =
    isVerifying || verifyEvents.length > 0 || hasVerification || verificationError !== null;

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

  function describeMissingSerial() {
    switch (serialAsk) {
      case "asking":
        return t("iot.calibration.write.askingSerial");
      case "unanswered":
        return t("iot.calibration.write.serialUnanswered");
      default:
        return t("iot.calibration.write.unitReportsNone");
    }
  }

  // Coefficients go to whatever is on the port, so the step names both serials and refuses
  // a unit that names another device.
  function renderUnit() {
    if (unit === undefined) return null;
    const reported = reportedSerialOf(unit);

    return (
      <section className="space-y-2">
        <div className="text-muted-foreground space-y-1 text-sm">
          {registeredSerial !== undefined &&
            renderSerialLine("iot.calibration.write.registeredAs", registeredSerial)}
          {reported === undefined ? (
            <p>{describeMissingSerial()}</p>
          ) : (
            renderSerialLine("iot.calibration.write.unitReports", reported)
          )}
          {reported === undefined && namesSerialFirmware && (
            <p>{t("iot.calibration.write.ambitSerialFirmware")}</p>
          )}
          {unit.kind === "uncomparable" && <p>{t("iot.calibration.write.uncomparable")}</p>}
        </div>
        {unit.kind === "mismatch" && (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.write.wrongUnit", {
                reported: unit.reported,
                expected: unit.expected,
              })}
            </AlertDescription>
          </Alert>
        )}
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
        {verificationError !== null && (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.write.verificationStopped", { reason: verificationError })}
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
      {isDisconnected && results === null && (
        <Alert variant="destructive">
          <AlertDescription>{t("iot.calibration.write.disconnected")}</AlertDescription>
        </Alert>
      )}
      {results === null && renderUnit()}
      {reportError !== null && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("iot.calibration.write.reportFailed")}
            <ApiErrorDetail error={reportError} />
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 md:grid-cols-2">{blocks.map(renderBlock)}</div>
      {replaced.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {t("iot.calibration.write.replaced", {
            count: replaced.length,
            blocks: formatList(locale, replaced),
          })}
        </p>
      )}
      {hasUnconfirmedBlock && (
        <Alert variant="destructive">
          <AlertDescription>{t("iot.calibration.write.partial")}</AlertDescription>
        </Alert>
      )}
      {renderCheck()}
    </div>
  );
}
