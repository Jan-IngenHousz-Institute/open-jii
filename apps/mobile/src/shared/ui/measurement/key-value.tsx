import React from "react";
import { View } from "react-native";
import { Text } from "~/shared/ui/text";

interface KeyValueProps {
  name: string;
  value: string | number;
}

export function KeyValue({ name, value }: KeyValueProps) {
  return (
    <View className="border-border w-full flex-row items-center justify-between border-b py-3">
      <Text numberOfLines={1} className="text-foreground flex-1 text-base font-medium">
        {name}
      </Text>

      <Text className="text-muted-foreground text-sm font-normal">{value}</Text>
    </View>
  );
}
