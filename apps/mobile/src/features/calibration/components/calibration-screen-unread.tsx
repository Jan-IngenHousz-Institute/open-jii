import React from "react";
import { Text, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";

interface CalibrationScreenUnreadProps {
  /** Why the screen has nothing to show. */
  message: string;
  /** Asks again for what failed; absent while offline, since the reads then go out by themselves. */
  onRetry?: () => void;
}

/** A screen whose records did not arrive. */
export function CalibrationScreenUnread({ message, onRetry }: CalibrationScreenUnreadProps) {
  const { t } = useTranslation("common");

  return (
    <View className="flex-1 items-center gap-4 px-6 py-16">
      <Text className="text-error text-center">{message}</Text>
      {onRetry === undefined ? null : (
        <Button title={t("retry")} variant="outline" onPress={onRetry} />
      )}
    </View>
  );
}
