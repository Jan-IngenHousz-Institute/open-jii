import { ActivityIndicator, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export function LargeSpinner({ children = "Loading..." }: { children?: string }) {
  const { primary } = useThemeColors();
  return (
    <View className="bg-background w-full flex-1 items-center justify-center">
      <ActivityIndicator size="large" color={primary} />
      <Text className="text-muted-foreground mt-4 text-lg font-semibold">{children}</Text>
    </View>
  );
}
