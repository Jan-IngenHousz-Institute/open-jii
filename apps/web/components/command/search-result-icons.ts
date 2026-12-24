import {
  BookOpen,
  Building2,
  ChartNoAxesCombined,
  Code,
  Cpu,
  FileSliders,
  LayoutDashboard,
  Leaf,
  Microscope,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { SearchResultType } from "@repo/api/domains/search/search.schema";

export const SEARCH_RESULT_ICONS: Partial<Record<string, LucideIcon>> = {
  experiment: Leaf,
  protocol: FileSliders,
  macro: Code,
  workbook: BookOpen,
  calibration_definition: Microscope,
  organization: Building2,
  device: Cpu,
  dashboard: LayoutDashboard,
  visualization: ChartNoAxesCombined,
} satisfies Record<SearchResultType, LucideIcon>;
