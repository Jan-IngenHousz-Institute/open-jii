"use client";

import { personName } from "@/components/people/person-name";
import { useLocale } from "@/hooks/useLocale";
import { CheckCircle2, XCircle } from "lucide-react";

import type { CalibrationWrite } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";

import { CalibrationWriteExchanges } from "./calibration-write-exchanges";

/** One write as it was reported, with each block's verdict and what crossed the wire for it. */
export function CalibrationWriteReport({ write }: { write: CalibrationWrite }) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const date = new Date(write.reportedAt).toLocaleString(locale);
  const results = Object.entries(write.results);
  // A write recorded before reports named a person names nobody, not an unnamed account.
  const isCarriedOver = write.reportedBy === null;
  const heading = isCarriedOver
    ? t("iot.calibration.run.reportedAt", { date })
    : t("iot.calibration.run.reportedBy", {
        date,
        name: personName({ displayName: write.reportedByName }, tCommon),
      });

  function renderResult([block, result]: (typeof results)[number]) {
    return (
      <li key={block} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-sm">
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
        </div>
        <CalibrationWriteExchanges block={block} exchanges={write.exchanges?.[block]} />
      </li>
    );
  }

  function renderSerial() {
    if (write.reportedSerial === null) {
      return isCarriedOver
        ? t("iot.calibration.run.reportSerialNotKept")
        : t("iot.calibration.run.reportSerialNone");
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
      <ul className="space-y-2">{results.map(renderResult)}</ul>
    </li>
  );
}
