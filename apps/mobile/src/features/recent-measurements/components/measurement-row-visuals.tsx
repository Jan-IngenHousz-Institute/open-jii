import { CloudAlert, CloudCheck, UploadCloud } from "lucide-react-native";
import React from "react";
import type { MeasurementStatus } from "~/features/recent-measurements/hooks/use-all-measurements";

interface StatusColors {
  primary: string;
  statusStaleForeground: string;
  destructive: string;
}

// Shared by the single-measurement row and the collapsed workbook-run row: a
// run header must stay visually identical to the rows it collapses.
export const STATUS_ICON: Record<MeasurementStatus, (colors: StatusColors) => React.ReactNode> = {
  successful: (colors) => <CloudCheck size={16} color={colors.primary} />,
  pending: (colors) => <UploadCloud size={16} color={colors.statusStaleForeground} />,
  failed: (colors) => <CloudAlert size={16} color={colors.destructive} />,
};
