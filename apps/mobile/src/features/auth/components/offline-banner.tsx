import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React from "react";
import { Linking, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useEnvVar } from "~/shared/stores/environment-store";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface OfflineBannerProps {
  online: boolean | undefined;
  checking: boolean;
  onRetry: () => void;
}

export function OfflineBanner({ online, checking, onRetry }: OfflineBannerProps) {
  const { statusStaleForeground } = useThemeColors();
  const { t } = useTranslation();
  const statusUri = useEnvVar("STATUS_URI");
  if (online !== false) return null;

  const openStatusPage = () => void Linking.openURL(statusUri);

  return (
    <View className="bg-status-stale mb-6 w-full gap-3 rounded-lg p-4">
      <View className="flex-row items-start gap-3" accessibilityLiveRegion="polite">
        <MaterialIcons name="wifi-off" size={24} color={statusStaleForeground} />
        <Text className="text-status-stale-foreground flex-1 text-base">
          {t("serverUnreachable")}
        </Text>
      </View>
      {checking && (
        <Text className="text-status-stale-foreground text-sm" accessibilityLiveRegion="polite">
          {t("checkingConnection")}
        </Text>
      )}
      <Text
        className="text-status-stale-foreground text-sm underline"
        onPress={openStatusPage}
        accessibilityRole="link"
      >
        {t("checkStatusPage")}
      </Text>
      <Button
        title={t("retry")}
        variant="secondary"
        onPress={onRetry}
        isLoading={checking}
        accessibilityRole="button"
        accessibilityLabel={checking ? t("checkingConnection") : t("retry")}
        accessibilityState={{ busy: checking, disabled: checking }}
      />
    </View>
  );
}
