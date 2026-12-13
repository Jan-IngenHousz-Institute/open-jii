import { Link, Stack } from "expo-router";
import { Text, View } from "react-native";
import { useTranslation } from "~/shared/i18n";

export default function NotFoundScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Stack.Screen options={{ title: "Oops!" }} />
      <View className="flex-1 items-center justify-center bg-background p-5">
        <Text className="text-xl font-bold text-foreground">{t("notFoundTitle")}</Text>

        <Link href="/" className="mt-4 py-4">
          <Text className="text-sm text-info">{t("notFoundCta")}</Text>
        </Link>
      </View>
    </>
  );
}
