import { BookOpen } from "lucide-react-native";
import React from "react";
import { Linking } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { showAlert } from "~/shared/ui/AlertDialog";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

const GUIDE_URL = "https://docs.openjii.org/docs/introduction/overview";

export function HomeGuideLink() {
  const { t } = useTranslation(["common", "home"]);
  const colors = useThemeColors();

  const open = async () => {
    try {
      if (await Linking.canOpenURL(GUIDE_URL)) {
        await Linking.openURL(GUIDE_URL);
        return;
      }
    } catch {
      // fall through to the alert
    }
    showAlert(t("common:errorTitle"), t("home:recent.guideUnavailable"));
  };

  return (
    <Button
      style={{ minHeight: 48 }}
      variant="quiet"
      title={t("home:recent.guide")}
      icon={<BookOpen size={17} color={colors.primary} />}
      onPress={() => void open()}
    />
  );
}
