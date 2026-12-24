import { View } from "react-native";
import { Text } from "~/shared/ui/text";

export function ErrorView({ error }: { error: Error | string }) {
  const message = typeof error === "string" ? error : error.message;

  return (
    <View className="bg-destructive mx-4 mt-4 rounded-xl px-4 py-3 shadow-lg">
      <Text className="text-destructive-foreground text-center text-base font-semibold">
        {message}
      </Text>
    </View>
  );
}
