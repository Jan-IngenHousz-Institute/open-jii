import { ChevronDown, ChevronRight } from "lucide-react-native";
import React, { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface MacroFieldGridProps {
  fields: { name: string; value?: string }[];
  /** Renders names only, dimmed: the macro reported these without a value. */
  muted?: boolean;
}

/** From this system font size on, half a row is too narrow for a name. */
const ONE_COLUMN_FONT_SCALE = 1.5;

/**
 * Two-column grid of macro fields. A macro run reports many small values at
 * once, so a full-width row each turns the result into a long scroll.
 */
export function MacroFieldGrid({ fields, muted = false }: MacroFieldGridProps) {
  const { fontScale } = useWindowDimensions();
  const cell = fontScale >= ONE_COLUMN_FONT_SCALE ? "w-full py-2" : "w-1/2 py-2 pr-3";

  return (
    <View className="flex-row flex-wrap">
      {fields.map((field, index) => (
        <View key={`${index}-${field.name}`} className={cell}>
          <Text
            className={
              muted
                ? "text-muted-foreground text-sm"
                : "text-foreground text-[20px] font-semibold tabular-nums"
            }
          >
            {muted ? "-" : field.value}
          </Text>
          <Text className="text-muted-foreground text-[13px]" numberOfLines={2}>
            {field.name}
          </Text>
        </View>
      ))}
    </View>
  );
}

interface MacroFieldDisclosureProps {
  label: string;
  children: React.ReactNode;
}

/** Collapsed-by-default section, so secondary output stays reachable but quiet. */
export function MacroFieldDisclosure({ label, children }: MacroFieldDisclosureProps) {
  const colors = useThemeColors();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <View className="border-border border-t">
      <Pressable
        className="min-h-12 flex-row items-center gap-2 py-2.5 active:opacity-70"
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
      >
        <Chevron size={16} color={colors.mutedForeground} />
        <Text className="text-foreground shrink text-base font-medium">{label}</Text>
      </Pressable>
      {open && <View className="pb-3">{children}</View>}
    </View>
  );
}
