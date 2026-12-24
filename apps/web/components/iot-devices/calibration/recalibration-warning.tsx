"use client";

import { AlertTriangle } from "lucide-react";

export function RecalibrationWarning({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-2 text-sm">
      <AlertTriangle className="text-status-stale-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}
