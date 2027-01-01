import { NativeTabs } from "expo-router/native-tabs";
import { View } from "react-native";
import { DeviceSheet } from "~/features/connection/components/device-sheet";
import { useAutoReconnect } from "~/features/connection/hooks/use-auto-reconnect";
import { useMeasurementCounts } from "~/features/recent-measurements/hooks/use-all-measurements";
import { usePruneExpiredMeasurements } from "~/features/recent-measurements/hooks/use-prune-expired-measurements";
import { WhatsNewSheet } from "~/features/release-notes/components/whats-new-sheet";
import { useIsDevelopment } from "~/shared/device/use-is-development";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { formatBadgeCount } from "~/shared/utils/format-badge-count";

import clockIcon from "../../../assets/tabs/clock.png";
import houseIcon from "../../../assets/tabs/house.png";
import userIcon from "../../../assets/tabs/user.png";
import workflowIcon from "../../../assets/tabs/workflow.png";

export default function TabLayout() {
  const colors = useThemeColors();
  const { t } = useTranslation("common");
  const { unsyncedCount } = useMeasurementCounts();
  const isDevelopment = useIsDevelopment();

  useAutoReconnect();
  usePruneExpiredMeasurements();

  const unsyncedBadge = formatBadgeCount(unsyncedCount);

  return (
    <View className="flex-1">
      <NativeTabs
        backBehavior="initialRoute"
        backgroundColor={colors.background}
        indicatorColor={colors.secondary}
        rippleColor={colors.secondary}
        iconColor={{ default: colors.mutedForeground, selected: colors.primary }}
        labelVisibilityMode="labeled"
        labelStyle={{
          default: { fontFamily: themeFonts.medium, color: colors.mutedForeground },
          selected: { fontFamily: themeFonts.semibold, color: colors.primary },
        }}
        badgeBackgroundColor={colors.destructive}
        badgeTextColor={colors.destructiveForeground}
      >
        <NativeTabs.Trigger name="(home)">
          <NativeTabs.Trigger.Icon src={houseIcon} />
          <NativeTabs.Trigger.Label>{t("tabs.home")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(measure)">
          <NativeTabs.Trigger.Icon src={workflowIcon} />
          <NativeTabs.Trigger.Label>{t("tabs.measure")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger
          name="(recent)"
          accessibilityLabel={
            unsyncedBadge ? t("tabs.recentUnsyncedA11y", { count: unsyncedCount }) : undefined
          }
        >
          <NativeTabs.Trigger.Icon src={clockIcon} />
          <NativeTabs.Trigger.Label>{t("tabs.recent")}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Badge hidden={!unsyncedBadge}>
            {unsyncedBadge}
          </NativeTabs.Trigger.Badge>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(profile)">
          <NativeTabs.Trigger.Icon src={userIcon} />
          <NativeTabs.Trigger.Label>{t("tabs.profile")}</NativeTabs.Trigger.Label>
          {/* `hidden` only works on a badge without text, so the text has to go as well. */}
          <NativeTabs.Trigger.Badge hidden={!isDevelopment}>
            {isDevelopment ? "DEV" : undefined}
          </NativeTabs.Trigger.Badge>
        </NativeTabs.Trigger>
      </NativeTabs>

      <DeviceSheet />
      <WhatsNewSheet />
    </View>
  );
}
