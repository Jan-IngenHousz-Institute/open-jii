import { cva } from "class-variance-authority";
import { CloudAlert, CloudCheck, UploadCloud } from "lucide-react-native";
import React from "react";
import type { MeasurementStatus } from "~/features/recent-measurements/hooks/use-all-measurements";
import type { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

type ThemeColors = ReturnType<typeof useThemeColors>;

// Shared by the single-measurement row and the collapsed workbook-run row: a
// run header must stay visually identical to the rows it collapses.
export const STATUS_ICON: Record<MeasurementStatus, (colors: ThemeColors) => React.ReactNode> = {
  successful: (colors) => <CloudCheck size={16} color={colors.statusActiveForeground} />,
  pending: (colors) => <UploadCloud size={16} color={colors.statusPublishedForeground} />,
  failed: (colors) => <CloudAlert size={16} color={colors.destructive} />,
};

export const answersTextStyle = cva("mb-1.5 text-base", {
  variants: {
    state: {
      true: "font-medium",
      false: "font-normal italic",
    },
  },
  // A caller with optional questions passes state: undefined; without a
  // default CVA applies neither variant and the empty text loses its italic.
  defaultVariants: { state: false },
});
