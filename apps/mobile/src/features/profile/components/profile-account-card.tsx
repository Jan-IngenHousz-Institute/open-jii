import { router } from "expo-router";
import { Compass, ExternalLink, HelpCircle, SlidersHorizontal } from "lucide-react-native";
import React from "react";
import { Linking, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { getEnvVar } from "~/shared/stores/environment-store";
import { showAlert } from "~/shared/ui/AlertDialog";
import { Card } from "~/shared/ui/Card";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface ProfileAccountCardProps {
  onOpenAppSettings: () => void;
}

export function ProfileAccountCard({ onOpenAppSettings }: ProfileAccountCardProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "profile"]);

  const openExternal = async (url: string) => {
    const canOpen = await Linking.canOpenURL(url);
    if (canOpen) {
      await Linking.openURL(url);
    } else {
      showAlert(t("common:errorTitle"), t("profile:cannotOpenWebProfile"));
    }
  };

  const handleOpenWebProfile = () =>
    openExternal(getEnvVar("NEXT_AUTH_URI") + "/en-US/platform/experiments");

  const handleOpenHelp = () => openExternal("https://docs.openjii.org/docs/introduction/overview");

  return (
    <View className="mb-4">
      <Text className="text-muted-foreground mb-2 px-1 text-[12px] font-bold uppercase tracking-wider">
        {t("profile:account.section")}
      </Text>
      <Card padded={false}>
        <RowItem
          icon={<Compass size={18} color={colors.secondaryForeground} />}
          iconBackgroundClassName="bg-secondary"
          title={t("profile:account.discover")}
          subtitle={t("profile:account.discoverSub")}
          onPress={() => router.push("/discover")}
        />
        <RowItem
          icon={<SlidersHorizontal size={18} color={colors.secondaryForeground} />}
          iconBackgroundClassName="bg-secondary"
          title={t("profile:account.appSettings")}
          subtitle={t("profile:account.appSettingsSub")}
          onPress={onOpenAppSettings}
        />
        <RowItem
          icon={<HelpCircle size={18} color={colors.secondaryForeground} />}
          iconBackgroundClassName="bg-secondary"
          title={t("profile:account.helpFeedback")}
          onPress={handleOpenHelp}
        />
        <RowItem
          icon={<ExternalLink size={18} color={colors.secondaryForeground} />}
          iconBackgroundClassName="bg-secondary"
          title={t("profile:openWebProfile")}
          subtitle={t("profile:account.openWebProfileSub")}
          onPress={() => void handleOpenWebProfile()}
          isLast
        />
      </Card>
    </View>
  );
}
