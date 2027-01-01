import * as Application from "expo-application";
import { ArrowRight, ArrowUpCircle } from "lucide-react-native";
import React from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useForceUpdateGate } from "~/features/force-update/hooks/use-force-update-gate";
import { useTranslation } from "~/shared/i18n";
import { showAlert } from "~/shared/ui/AlertDialog";
import { Button } from "~/shared/ui/Button";
import { CtfRichText } from "~/shared/ui/ctf-rich-text";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { PageForceUpdateFieldsFragment } from "@repo/cms/lib/__generated/sdk";

/**
 * Replaces the app tree with a full-screen gate when the running version is
 * gated (no navigation or background calls while gated). Must be mounted inside
 * the query/safe-area/theme providers.
 */
export function ForceUpdateGate({
  children,
  onStatusChange,
}: {
  children: React.ReactNode;
  onStatusChange?: (status: ReturnType<typeof useForceUpdateGate>["status"]) => void;
}) {
  const { status, gate } = useForceUpdateGate();

  React.useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);

  if (status === "checking") return null;
  if (status === "gated" && gate) return <ForceUpdateScreen gate={gate} />;

  return <>{children}</>;
}

function ForceUpdateScreen({ gate }: { gate: PageForceUpdateFieldsFragment }) {
  const insets = useSafeAreaInsets();
  const themeColors = useThemeColors();
  const { t } = useTranslation("forceUpdate");

  const url = gate.updateCta?.url ?? undefined;
  const running = Application.nativeApplicationVersion ?? undefined;

  return (
    <View
      className="bg-background flex-1 gap-5 px-6"
      style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}
    >
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
        showsVerticalScrollIndicator={false}
      >
        <View className="mb-7 items-center">
          <ArrowUpCircle size={48} color={themeColors.primary} />
        </View>

        <Text className="text-foreground mb-2 text-center text-3xl font-semibold">
          {gate.title ?? t("title")}
        </Text>

        {/* Current → required version */}
        {gate.minVersion ? (
          <View className="mb-6 flex-row items-center justify-center gap-2">
            {running ? (
              <Text className="text-muted-foreground text-[15px] tabular-nums">v{running}</Text>
            ) : null}
            {running ? <ArrowRight size={14} color={themeColors.foreground} /> : null}
            <Text className="text-primary text-[15px] font-semibold tabular-nums">
              v{gate.minVersion}+
            </Text>
          </View>
        ) : null}

        <View className="w-full">
          {gate.body?.json ? (
            <CtfRichText json={gate.body.json} textClass="text-foreground" />
          ) : (
            <Text className="text-muted-foreground text-center text-base leading-6">
              {t("description")}
            </Text>
          )}
        </View>
      </ScrollView>

      <Button
        title={gate.updateCta?.label ?? t("cta")}
        variant="primary"
        isDisabled={!url}
        onPress={() => {
          if (!url) return;
          Linking.openURL(url).catch(() => showAlert(t("openLinkFailed"), url));
        }}
      />
    </View>
  );
}
