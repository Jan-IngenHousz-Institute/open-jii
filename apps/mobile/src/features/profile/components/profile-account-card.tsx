import { router } from "expo-router";
import {
  Building2,
  ExternalLink,
  HelpCircle,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react-native";
import React from "react";
import { Linking, View } from "react-native";
import { useWhatsNew } from "~/features/release-notes/hooks/use-whats-new";
import { useWhatsNewSheetStore } from "~/features/release-notes/stores/use-whats-new-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { getEnvVar } from "~/shared/stores/environment-store";
import { showAlert } from "~/shared/ui/AlertDialog";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { SectionHeading } from "~/shared/ui/section-heading";

interface ProfileAccountCardProps {
  onOpenAppSettings: () => void;
}

export function ProfileAccountCard({ onOpenAppSettings }: ProfileAccountCardProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "profile", "whatsNew"]);
  const { unreadCount } = useWhatsNew();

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
    <View className="mb-8">
      <SectionHeading title={t("profile:account.section")} />
      <RowItem
        icon={<Building2 size={22} color={colors.primary} />}
        title={t("profile:account.organizations")}
        subtitle={t("profile:account.organizationsSub")}
        onPress={() => router.push("/discover?tab=organizations")}
      />
      <RowItem
        icon={<SlidersHorizontal size={22} color={colors.primary} />}
        title={t("profile:account.appSettings")}
        subtitle={t("profile:account.appSettingsSub")}
        onPress={onOpenAppSettings}
      />
      <RowItem
        icon={<Sparkles size={22} color={colors.primary} />}
        title={t("whatsNew:card.title")}
        subtitle={
          unreadCount > 0
            ? t("whatsNew:card.subtitleUnread", { count: unreadCount })
            : t("whatsNew:card.subtitleCaughtUp")
        }
        onPress={() => useWhatsNewSheetStore.getState().open()}
      />
      <RowItem
        icon={<HelpCircle size={22} color={colors.primary} />}
        title={t("profile:account.helpFeedback")}
        onPress={handleOpenHelp}
      />
      <RowItem
        icon={<ExternalLink size={22} color={colors.primary} />}
        title={t("profile:openWebProfile")}
        subtitle={t("profile:account.openWebProfileSub")}
        onPress={() => void handleOpenWebProfile()}
        isLast
      />
    </View>
  );
}
