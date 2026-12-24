import React from "react";
import { View } from "react-native";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

interface SectionHeadingProps {
  title: string;
  /** One line under the title that says what the section means. */
  hint?: string;
  className?: string;
}

export function SectionHeading({ title, hint, className }: SectionHeadingProps) {
  return (
    <View className={cn("gap-0.5", className)}>
      <Text className="text-muted-foreground text-[15px] font-semibold" accessibilityRole="header">
        {title}
      </Text>
      {hint ? <Text className="text-muted-foreground text-sm">{hint}</Text> : null}
    </View>
  );
}
