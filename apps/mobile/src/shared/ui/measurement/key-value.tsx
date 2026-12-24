import React from "react";
import { View } from "react-native";
import { Text } from "~/shared/ui/text";

interface KeyValueProps {
  name: string;
  value: string | number;
}

export function KeyValue({ name, value }: KeyValueProps) {
  return (
    <View className="border-border w-full flex-row items-center justify-between gap-3 border-b py-3">
      <Text className="text-foreground flex-1 text-base font-medium">{name}</Text>

      <Text className="text-muted-foreground shrink text-base tabular-nums">{value}</Text>
    </View>
  );
}
