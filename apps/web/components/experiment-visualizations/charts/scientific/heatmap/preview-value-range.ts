import { createContext } from "react";
import type { RefObject } from "react";

import type { HeatmapValueRange } from "./options";

export const HeatmapPreviewValueRange = createContext<RefObject<
  HeatmapValueRange | undefined
> | null>(null);
