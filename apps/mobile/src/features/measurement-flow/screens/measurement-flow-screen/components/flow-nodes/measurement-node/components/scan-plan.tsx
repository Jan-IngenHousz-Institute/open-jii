import React from "react";
import { View } from "react-native";
import type { ScanTiming } from "~/features/connection/utils/plan-scan";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

const NOTE = "text-muted-foreground text-[14px] tabular-nums";

interface ScanPlanProps {
  /** One per device, undefined if unknown. The longest is shown, because the round lasts that long. */
  timings: (ScanTiming | undefined)[];
}

/** What the protocol does and how long it takes. For before and after a scan, not while it runs. */
export function ScanPlan({ timings }: ScanPlanProps) {
  const { t } = useTranslation("measurementFlow");
  const known = timings.filter((timing) => timing !== undefined);
  if (known.length === 0) return null;
  const longest = known.reduce((a, b) => (b.totalMs > a.totalMs ? b : a));
  const isIncomplete = known.length < timings.length || known.some((p) => p.partial);

  return (
    <View className="gap-0.5">
      <Text className="text-foreground text-[15px] font-medium tabular-nums">
        {t(
          isIncomplete
            ? "measurementFlow:measurementNode.scanning.subtotal"
            : "measurementFlow:measurementNode.scanning.scheduled",
          { ms: longest.totalMs },
        )}
      </Text>
      <Text className={NOTE}>
        {t("measurementFlow:measurementNode.scanning.breakdown", {
          pulse: longest.pulseMs,
          wait: longest.waitMs,
          illumination: longest.illuminationMs,
        })}
      </Text>
      {isIncomplete && (
        <Text className={NOTE}>{t("measurementFlow:measurementNode.scanning.partial")}</Text>
      )}
      {known.some((p) => !p.verified) && (
        <Text className={NOTE}>{t("measurementFlow:measurementNode.scanning.unverified")}</Text>
      )}
    </View>
  );
}
