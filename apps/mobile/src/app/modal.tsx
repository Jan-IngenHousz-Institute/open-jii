import { StatusBar } from "expo-status-bar";
import { Platform, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

export default function ModalScreen() {
  const { t } = useTranslation();
  return (
    <View className="bg-background flex-1 items-center justify-center">
      <Text className="text-foreground text-xl font-semibold">{t("modalTitle")}</Text>
      <View className="bg-muted my-8 h-px w-4/5" />
      <Text className="text-foreground">{t("modalExample")}</Text>

      {/* Use a light status bar on iOS to account for the black space above the modal */}
      <StatusBar style={Platform.OS === "ios" ? "light" : "auto"} />
    </View>
  );
}
