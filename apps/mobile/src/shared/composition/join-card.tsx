import { router } from "expo-router";
import { Compass, QrCode } from "lucide-react-native";
import React from "react";
import { useJoinCodeEntrySheet } from "~/features/experiments/hooks/use-join-code-entry-sheet";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

/** The ways to a new experiment: always on Measure, and on Home while there is no experiment. */
export function JoinCard() {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const joinCode = useJoinCodeEntrySheet();

  return (
    <>
      <RowItem
        icon={<QrCode size={22} color={colors.primary} />}
        title={t("picker.join")}
        subtitle={t("picker.joinSub")}
        onPress={joinCode.open}
      />
      <RowItem
        icon={<Compass size={22} color={colors.primary} />}
        title={t("picker.discover")}
        subtitle={t("picker.discoverSub")}
        onPress={() => router.push("/discover")}
        isLast
      />
      {joinCode.sheet}
    </>
  );
}
