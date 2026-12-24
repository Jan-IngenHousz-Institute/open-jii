"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { useLocale } from "@/hooks/useLocale";
import { CheckCircle2, CircleDashed, History } from "lucide-react";

import type {
  CalibrationWrite,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";

import { CalibrationSeriesTable } from "../result/calibration-series-table";
import { CalibrationWriteReport } from "./calibration-write-report";

/**
 * Whether a run's coefficients reached the hardware, and what the device read back
 * afterwards. Approval and the write are separate events, so a session can be approved
 * on record with nothing on the device.
 */
export function CalibrationWriteRecord({ applied }: { applied: DeviceCalibration }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const blocks = Object.entries(applied.blockWrittenAt);
  const verification = Object.entries(applied.verification ?? {});
  const hasReports = applied.writes.length > 0;
  const isEveryBlockVerified = blocks.every(([, writtenAt]) => writtenAt !== null);
  const isPartlyReplaced =
    applied.supersededAt === null &&
    Object.values(applied.blockSupersededAt).some((replacedAt) => replacedAt !== null);

  // Entries carried over from before the write log name nobody, and hold one time for all blocks.
  function isCarriedOver(writtenAt: string | null): boolean {
    const entry = applied.writes.find((write) => write.reportedAt === writtenAt);
    return entry?.reportedBy === null;
  }

  function describeBlock(writtenAt: string | null, replacedAt: string | null) {
    if (writtenAt !== null) {
      return isCarriedOver(writtenAt)
        ? t("iot.calibration.run.blockWrittenTimeNotKept")
        : t("iot.calibration.run.blockWritten", {
            date: new Date(writtenAt).toLocaleString(locale),
          });
    }
    return replacedAt === null
      ? t("iot.calibration.run.blockUnwritten")
      : t("iot.calibration.run.blockUnwrittenInForce");
  }

  function renderBlock([block, writtenAt]: (typeof blocks)[number]) {
    const replacedAt = applied.blockSupersededAt[block];

    return (
      <li key={block} className="flex flex-wrap items-center gap-2 text-sm">
        {writtenAt === null ? (
          <CircleDashed className="text-muted-foreground size-4 shrink-0" aria-hidden />
        ) : (
          <CheckCircle2 className="text-primary size-4 shrink-0" aria-hidden />
        )}
        <span className="font-medium">{block}</span>
        <span className="text-muted-foreground">{describeBlock(writtenAt, replacedAt)}</span>
        {replacedAt !== null && (
          <span className="text-muted-foreground inline-flex items-center gap-1">
            <History className="size-3.5 shrink-0" aria-hidden />
            {t("iot.calibration.run.blockReplaced", {
              date: new Date(replacedAt).toLocaleString(locale),
            })}
          </span>
        )}
      </li>
    );
  }

  function renderWrite(write: CalibrationWrite) {
    return <CalibrationWriteReport key={write.id} write={write} />;
  }

  function renderVerificationSeries([series, rows]: (typeof verification)[number]) {
    return <CalibrationSeriesTable key={series} series={series} rows={rows} />;
  }

  function renderWrittenSerial() {
    if (applied.writtenSerial === null) {
      return (
        <p>
          {isCarriedOver(applied.writtenToDeviceAt)
            ? t("iot.calibration.run.writtenSerialNotKept")
            : t("iot.calibration.run.writtenSerialNone")}
        </p>
      );
    }
    return (
      <p>
        <Trans
          t={t}
          i18nKey="iot.calibration.run.writtenSerial"
          values={{ serial: applied.writtenSerial }}
          components={{ serial: <span className="font-mono">{applied.writtenSerial}</span> }}
        />
      </p>
    );
  }

  function renderStatus() {
    const writtenAt = applied.writtenToDeviceAt;
    if (writtenAt !== null) {
      return (
        <div className="text-muted-foreground space-y-1 text-sm">
          <p>
            {t(
              isEveryBlockVerified
                ? "iot.calibration.run.writtenAt"
                : "iot.calibration.run.writtenAtRest",
              { date: new Date(writtenAt).toLocaleString(locale) },
            )}
          </p>
          {renderWrittenSerial()}
        </div>
      );
    }

    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <CircleDashed className="size-4 shrink-0" aria-hidden />
        {hasReports
          ? t("iot.calibration.run.writeIncomplete")
          : t("iot.calibration.run.writeNever")}
      </p>
    );
  }

  function renderSuperseded(supersededAt: string) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <History className="size-4 shrink-0" aria-hidden />
        {t("iot.calibration.run.superseded", {
          date: new Date(supersededAt).toLocaleString(locale),
        })}
      </p>
    );
  }

  return (
    <PanelCard title={t("iot.calibration.run.writeTitle")}>
      <div className="space-y-4">
        {renderStatus()}
        {applied.supersededAt !== null && renderSuperseded(applied.supersededAt)}
        {(hasReports || isPartlyReplaced) && (
          <ul className="space-y-1">{blocks.map(renderBlock)}</ul>
        )}
        {hasReports && (
          <div className="space-y-3">
            <p className="text-sm font-medium">{t("iot.calibration.run.reportsTitle")}</p>
            <ol className="space-y-3">{applied.writes.map(renderWrite)}</ol>
          </div>
        )}
        {verification.length > 0 && (
          <div className="space-y-3">
            <p className="text-sm font-medium">{t("iot.calibration.run.verificationTitle")}</p>
            {verification.map(renderVerificationSeries)}
          </div>
        )}
      </div>
    </PanelCard>
  );
}
