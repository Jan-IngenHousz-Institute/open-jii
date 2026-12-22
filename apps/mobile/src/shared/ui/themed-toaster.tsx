import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react-native";
import React from "react";
import { Toaster } from "sonner-native";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

const ICON_SIZE = 20;

/** The one toast host. Its library draws with its own palette unless told otherwise. */
export function ThemedToaster() {
  const colors = useThemeColors();
  return (
    <Toaster
      theme={colors.scheme}
      icons={{
        success: <CircleCheck size={ICON_SIZE} color={colors.statusActiveForeground} />,
        error: <CircleAlert size={ICON_SIZE} color={colors.destructive} />,
        warning: <TriangleAlert size={ICON_SIZE} color={colors.statusStaleForeground} />,
        info: <Info size={ICON_SIZE} color={colors.mutedForeground} />,
      }}
      toastOptions={{
        style: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
        titleStyle: {
          color: colors.foreground,
          fontFamily: themeFonts.medium,
          // eslint-disable-next-line no-restricted-syntax -- removes the library's own weight
          fontWeight: "normal",
        },
        descriptionStyle: { color: colors.mutedForeground, fontFamily: themeFonts.sans },
      }}
    />
  );
}
