"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { useMemo } from "react";

import { shortcutsFor } from "./shortcut-catalogue";
import type { Shortcut } from "./shortcut-catalogue";

export function useShortcuts(locale: string): Shortcut[] {
  const isCalibrationEnabled = useIsCalibrationEnabled();
  return useMemo(
    () => shortcutsFor({ locale, flags: { calibrations: isCalibrationEnabled } }),
    [locale, isCalibrationEnabled],
  );
}
