import { ActivityIndicator, Text, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

export function LargeSpinner({ children = "Loading..." }: { children?: string }) {
  const { brand } = useThemeColors();
  return (
    <View className="w-full flex-1 items-center justify-center bg-background">
      <ActivityIndicator size="large" color={brand} />
      <Text className="mt-4 text-lg font-semibold text-muted-foreground">{children}</Text>
    </View>
  );
}
