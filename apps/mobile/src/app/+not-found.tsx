import { Link, Stack } from "expo-router";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

export default function NotFoundScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Stack.Screen options={{ title: "Oops!" }} />
      <View className="bg-background flex-1 items-center justify-center p-5">
        <Text className="text-foreground text-xl font-bold">{t("notFoundTitle")}</Text>

        <Link href="/" className="mt-4 py-4">
          <Text className="text-status-published-foreground text-sm">{t("notFoundCta")}</Text>
        </Link>
      </View>
    </>
  );
}
