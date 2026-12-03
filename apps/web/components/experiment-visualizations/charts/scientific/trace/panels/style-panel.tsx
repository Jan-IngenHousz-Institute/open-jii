"use client";

import { DisplayOptionsSection } from "../../../../workspace/style-sections/display-options-section";
import type { ChartPanelProps } from "../../../types";

export function TraceStylePanel({ form, flat }: ChartPanelProps) {
  return <DisplayOptionsSection form={form} hideLegend flat={flat} />;
}
