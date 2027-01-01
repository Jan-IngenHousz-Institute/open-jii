import { DateTime } from "luxon";
import React from "react";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Card } from "~/shared/ui/Card";
import { Text } from "~/shared/ui/text";

import type {
  CalibrationWrite,
  CalibrationWriteResults,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationWriteRecordProps {
  write: CalibrationWrite;
}

/** One write to the sensor as it was reported, block by block. */
export function CalibrationWriteRecord({ write }: CalibrationWriteRecordProps) {
  const { t, i18n } = useTranslation("calibration");
  const reportedAt = DateTime.fromISO(write.reportedAt)
    .setLocale(luxonLocale(i18n.language))
    .toLocaleString(DateTime.DATETIME_MED);

  // Entries carried over from before the write log name nobody.
  const isSerialNotKept = write.reportedBy === null && write.reportedSerial === null;

  function renderBlock([block, result]: [string, CalibrationWriteResults[string]]) {
    return (
      <Text key={block} className="text-muted-foreground text-[13px]">
        {t(result.verified ? "end.blockVerified" : "end.blockNotVerified", { block })}
      </Text>
    );
  }

  return (
    <Card className="gap-1">
      <Text className="text-foreground text-[13px]">
        {isSerialNotKept
          ? t("report.writtenAtNotKept", { date: reportedAt })
          : t("report.writtenAt", {
              date: reportedAt,
              serial: write.reportedSerial ?? t("report.unknown"),
            })}
      </Text>
      {Object.entries(write.results).map(renderBlock)}
    </Card>
  );
}
