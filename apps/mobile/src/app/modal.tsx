import { StatusBar } from "expo-status-bar";
import { Platform, Text, View } from "react-native";
import { useTranslation } from "~/shared/i18n";

export default function ModalScreen() {
  const { t } = useTranslation();
  return (
    <View className="flex-1 items-center justify-center bg-background">
      <Text className="text-xl font-bold text-foreground">{t("modalTitle")}</Text>
      <View className="my-8 h-px w-4/5 bg-divider" />
      <Text className="text-foreground">{t("modalExample")}</Text>

      {/* Use a light status bar on iOS to account for the black space above the modal */}
      <StatusBar style={Platform.OS === "ios" ? "light" : "auto"} />
    </View>
  );
}
