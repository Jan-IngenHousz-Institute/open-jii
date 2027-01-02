import { Stack } from "expo-router";
import { useWindowDimensions } from "react-native";
import { HeaderDeviceChip } from "~/shared/composition/header-device-chip";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { HEADER_MAX_FONT_SCALE } from "~/shared/ui/header-font-scale";
import { useNarrowHeader } from "~/shared/ui/hooks/use-narrow-header";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

// A native title sits at 16 and the pages at 22, so the words would start on two edges.
function TabTitle({ children }: { children: string }) {
  return (
    <Text
      accessibilityRole="header"
      className="text-foreground ml-1.5 text-[24px] font-semibold"
      maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
      numberOfLines={1}
    >
      {children}
    </Text>
  );
}

/** The stack inside every tab: one native header, and pages that keep the tab bar. */
export function TabStack({ segment }: { segment: string }) {
  const colors = useThemeColors();
  const { t } = useTranslation("common");
  const { fontScale } = useWindowDimensions();
  const narrowHeader = useNarrowHeader();
  // Native titles have no maximum scale of their own, so the size gives way.
  const titleSize = (size: number) => size * Math.min(1, HEADER_MAX_FONT_SCALE / fontScale);
  const tabRoot = { headerTitle: TabTitle };

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.foreground,
        headerTitleStyle: { fontFamily: themeFonts.semibold, fontSize: titleSize(20) },
        headerShadowVisible: false,
        headerRight: () => <HeaderDeviceChip compact={narrowHeader} />,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      {segment === "(home)" ? (
        <Stack.Screen name="index" options={{ title: t("tabs.home"), headerShown: false }} />
      ) : null}
      {segment === "(home)" ? (
        <Stack.Screen name="experiments" options={{ ...tabRoot, title: "Data" }} />
      ) : null}
      {segment === "(measure)" ? (
        <Stack.Screen name="measure" options={{ ...tabRoot, title: t("tabs.measure") }} />
      ) : null}
      {segment === "(recent)" ? (
        <Stack.Screen
          name="recent-measurements"
          options={{ ...tabRoot, title: t("tabs.recent") }}
        />
      ) : null}
      {segment === "(profile)" ? (
        <Stack.Screen name="profile" options={{ ...tabRoot, title: t("tabs.profile") }} />
      ) : null}
    </Stack>
  );
}
