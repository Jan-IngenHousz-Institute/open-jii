import React from "react";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { TextProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

interface StepPageProps {
  children: ReactNode;
  /** Buttons that stay in place. Without them the flow's Back and Next bar follows. */
  footer?: ReactNode;
  /** Leaves scrolling to the content, e.g. a long list. */
  fill?: boolean;
}

/** One step of the workbook: what to do right under the header, the main action at the thumb. */
export function StepPage({ children, footer, fill = false }: StepPageProps) {
  const insets = useSafeAreaInsets();

  return (
    <View className="flex-1">
      {fill ? (
        <View className="flex-1 px-[22px] pt-5">{children}</View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            // Lets a step spread over the height it gets, and scroll when it needs more.
            flexGrow: 1,
            paddingHorizontal: 22,
            paddingTop: 20,
            paddingBottom: 8,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      )}
      {footer ? (
        <View className="gap-1 px-[22px] pt-2" style={{ paddingBottom: insets.bottom + 12 }}>
          {footer}
        </View>
      ) : null}
    </View>
  );
}

/** Type and how far it follows the system setting: a long question must leave room for its answers. */
function titleSize(length: number): { type: string; maxScale: number } {
  if (length < 60) return { type: "text-[30px] leading-[36px]", maxScale: 1.6 };
  if (length < 140) return { type: "text-[25px] leading-[31px]", maxScale: 1.5 };
  return { type: "text-[21px] leading-[28px]", maxScale: 1.3 };
}

interface StepTitleProps extends TextProps {
  children: string;
}

/** The question or the main message of a step. Long ones get smaller type before they scroll. */
export function StepTitle({ children, className, ...props }: StepTitleProps) {
  const { type, maxScale } = titleSize(children.length);
  return (
    <Text
      accessibilityRole="header"
      maxFontSizeMultiplier={maxScale}
      {...props}
      className={cn("text-foreground font-bold", type, className)}
    >
      {children}
    </Text>
  );
}
