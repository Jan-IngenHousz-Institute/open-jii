import { ChevronRight } from "lucide-react-native";
import React, { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface RowItemProps {
  icon?: ReactNode;
  iconBackgroundClassName?: string;
  iconColorClassName?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  isLast?: boolean;
  className?: string;
}

export function RowItem({
  icon,
  iconBackgroundClassName = "bg-muted",
  iconColorClassName = "text-foreground",
  title,
  subtitle,
  right,
  onPress,
  danger,
  isLast,
  className,
}: RowItemProps) {
  const themeColors = useThemeColors();
  const Container: typeof View | typeof Pressable = onPress ? Pressable : View;
  const titleClass = danger ? "text-destructive" : "text-foreground";

  return (
    <Container
      onPress={onPress}
      className={cn(
        "flex-row items-center gap-3 px-4 py-3",
        !isLast && "border-border border-b",
        className,
      )}
    >
      {icon ? (
        <View
          className={cn(
            "h-9 w-9 items-center justify-center rounded-xl",
            danger ? "bg-destructive/15" : iconBackgroundClassName,
            iconColorClassName,
          )}
        >
          {icon}
        </View>
      ) : null}
      <View className="min-w-0 flex-1">
        <Text className={cn("text-[15px] font-semibold", titleClass)} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text className="text-muted-foreground mt-0.5 text-[12px]" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress ? <ChevronRight size={18} color={themeColors.mutedForeground} /> : null)}
    </Container>
  );
}
