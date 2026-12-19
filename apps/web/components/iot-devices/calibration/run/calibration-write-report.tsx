"use client";

import { useGetUserProfile } from "@/hooks/profile/useGetUserProfile/useGetUserProfile";
import { useLocale } from "@/hooks/useLocale";
import { CheckCircle2, XCircle } from "lucide-react";

import type { CalibrationWrite } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";

/** One write report as it arrived, with each block's verdict in that report. */
export function CalibrationWriteReport({ write }: { write: CalibrationWrite }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const reporter = useGetUserProfile(write.reportedBy ?? "");

  const date = new Date(write.reportedAt).toLocaleString(locale);
  const results = Object.entries(write.results);
  const heading = reporter.data
    ? t("iot.calibration.run.reportedBy", {
        date,
        name: `${reporter.data.firstName} ${reporter.data.lastName}`,
      })
    : t("iot.calibration.run.reportedAt", { date });

  function renderResult([block, result]: (typeof results)[number]) {
    return (
      <li key={block} className="flex flex-wrap items-center gap-2 text-sm">
        {result.verified ? (
          <CheckCircle2 className="text-primary size-4 shrink-0" aria-hidden />
        ) : (
          <XCircle className="text-destructive size-4 shrink-0" aria-hidden />
        )}
        <span className="font-medium">{block}</span>
        <span className="text-muted-foreground">
          {result.verified
            ? t("iot.calibration.write.verified")
            : t("iot.calibration.write.failed")}
        </span>
        {result.error !== undefined && (
          <span className="text-destructive font-mono text-xs">{result.error}</span>
        )}
      </li>
    );
  }

  function renderSerial() {
    if (write.reportedSerial === null) {
      return t("iot.calibration.run.reportSerialNone");
    }
    return (
      <Trans
        t={t}
        i18nKey="iot.calibration.run.reportSerial"
        values={{ serial: write.reportedSerial }}
        components={{ serial: <span className="font-mono">{write.reportedSerial}</span> }}
      />
    );
  }

  return (
    <li className="space-y-1">
      <p className="text-sm font-medium">{heading}</p>
      <p className="text-muted-foreground text-sm">{renderSerial()}</p>
      <ul className="space-y-1">{results.map(renderResult)}</ul>
    </li>
  );
}
