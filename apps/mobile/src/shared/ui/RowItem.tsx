import { ChevronRight } from "lucide-react-native";
import React, { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface RowItemProps {
  icon?: ReactNode;
  title: string;
  subtitle?: ReactNode;
  /** A second line of facts, under the subtitle. */
  meta?: ReactNode;
  /** Cuts a name someone else chose, so one very long name does not fill the list. */
  titleLines?: number;
  /** `large` is for a list where the row is what the page is about. */
  size?: "default" | "large";
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  isLast?: boolean;
  className?: string;
}

/** One line of a list. It lies on the page itself: no card around it and no tile behind the icon. */
export function RowItem({
  icon,
  title,
  subtitle,
  meta,
  titleLines,
  size = "default",
  right,
  onPress,
  danger,
  isLast,
  className,
}: RowItemProps) {
  const themeColors = useThemeColors();
  const Container: typeof View | typeof Pressable = onPress ? Pressable : View;
  const large = size === "large";

  return (
    <Container
      onPress={onPress}
      accessibilityRole={onPress ? "button" : undefined}
      className={cn("flex-row gap-4", onPress && "active:opacity-60", className)}
    >
      {icon ? (
        <View className="h-6 w-6 items-center justify-center" style={{ marginTop: 14 }}>
          {icon}
        </View>
      ) : null}
      {/* The line starts at the words, so it separates two rows without closing them in. */}
      <View
        className={cn(
          "min-w-0 flex-1 flex-row items-center gap-3",
          large ? "py-5" : "py-3.5",
          !isLast && "border-border border-b",
        )}
      >
        <View className="min-w-0 flex-1">
          <Text
            className={cn(
              large ? "text-[20px] font-semibold leading-[26px]" : "text-[16px] font-medium",
              danger ? "text-destructive" : "text-foreground",
            )}
            numberOfLines={titleLines}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              className={cn(
                "text-muted-foreground",
                large ? "mt-1 text-[14px]" : "mt-0.5 text-[13px]",
              )}
              numberOfLines={large ? 2 : undefined}
            >
              {subtitle}
            </Text>
          ) : null}
          {meta ? <View className="mt-2">{meta}</View> : null}
        </View>
        {right ?? (onPress ? <ChevronRight size={18} color={themeColors.mutedForeground} /> : null)}
      </View>
    </Container>
  );
}
