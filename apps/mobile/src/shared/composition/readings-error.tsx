import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

/** In place of readings this phone could not read, so that it does not look as if there are none. */
export function ReadingsError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(["common", "recentMeasurements"]);
  return (
    <View className="items-center gap-2 px-[22px] py-6" accessibilityLiveRegion="polite">
      <Text className="text-foreground text-center text-xl font-semibold">
        {t("recentMeasurements:readError.title")}
      </Text>
      <Text className="text-muted-foreground text-center text-base">
        {t("recentMeasurements:readError.hint")}
      </Text>
      <Button title={t("common:retry")} variant="secondary" onPress={onRetry} />
    </View>
  );
}
