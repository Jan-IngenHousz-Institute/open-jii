import { DateTime } from "luxon";
import React from "react";
import { View } from "react-native";
import { coefficientText } from "~/features/calibration/domain/coefficient-text";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Card } from "~/shared/ui/Card";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

import type {
  ActiveCalibrationBlock,
  ActiveDeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationInForceCardProps {
  /** Null for a sensor that has never been calibrated. */
  active: ActiveDeviceCalibration | null;
}

export function CalibrationInForceCard({ active }: CalibrationInForceCardProps) {
  const { t, i18n } = useTranslation("calibration");
  const blocks = Object.entries(active?.blocks ?? {});

  // A failed write may have left part of the block on the sensor, whatever an earlier one put there.
  function isUnconfirmed({ writeResult }: ActiveCalibrationBlock): boolean {
    return writeResult?.verified === false;
  }

  function writtenText(block: ActiveCalibrationBlock): string {
    if (isUnconfirmed(block)) {
      return t("history.unconfirmed");
    }
    if (block.writtenToDeviceAt === null) {
      return t("history.notOnSensor");
    }
    const date = DateTime.fromISO(block.writtenToDeviceAt)
      .setLocale(luxonLocale(i18n.language))
      .toLocaleString(DateTime.DATE_MED);
    return t("history.onSensor", { date });
  }

  function renderCoefficient([coefficient, value]: [string, number | number[]]) {
    return (
      <View key={coefficient} className="flex-row justify-between gap-3">
        <Text className="text-foreground text-[13px]">{coefficient}</Text>
        <Text className="text-foreground shrink font-mono text-[13px]">
          {coefficientText(value)}
        </Text>
      </View>
    );
  }

  function renderBlock([name, block]: [string, ActiveCalibrationBlock]) {
    return (
      <View key={name} className="border-border gap-1 border-t pt-2">
        <Text className="text-foreground text-[14px] font-bold">{name}</Text>
        {Object.entries(block.coefficients).map(renderCoefficient)}
        <Text
          className={cn(
            "text-[12px]",
            isUnconfirmed(block) ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {writtenText(block)}
        </Text>
      </View>
    );
  }

  return (
    <Card className="gap-2">
      <Text className="text-foreground text-[15px] font-bold">{t("history.inForce")}</Text>
      {blocks.length === 0 ? (
        <Text className="text-muted-foreground text-[13px]">{t("history.neverCalibrated")}</Text>
      ) : (
        blocks.map(renderBlock)
      )}
    </Card>
  );
}
