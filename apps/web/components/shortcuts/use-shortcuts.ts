"use client";

import { useAssistant } from "@/components/assistant/assistant-context";
import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { useMemo } from "react";

import { shortcutsFor } from "./shortcut-catalogue";
import type { Shortcut } from "./shortcut-catalogue";

export function useShortcuts(locale: string): Shortcut[] {
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const isAssistantEnabled = useAssistant() !== null;
  return useMemo(
    () =>
      shortcutsFor({
        locale,
        flags: { calibrations: isCalibrationEnabled, assistant: isAssistantEnabled },
      }),
    [locale, isCalibrationEnabled, isAssistantEnabled],
  );
}
