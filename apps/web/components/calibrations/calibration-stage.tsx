"use client";

import { SettingsCard } from "@/components/shared/settings-card";
import type { ReactNode } from "react";

interface CalibrationStageProps {
  index: number;
  title: string;
  note?: string;
  summary?: ReactNode;
  children: ReactNode;
}

/**
 * One stage of the procedure, numbered in the order a run executes it.
 *
 * The platform's own section chrome rather than a hand-rolled heading: four stages down a
 * long page need a boundary a reader can see, and this is the one every other surface uses.
 */
export function CalibrationStage({ index, title, note, summary, children }: CalibrationStageProps) {
  return (
    <SettingsCard
      title={
        <span className="flex items-center gap-2.5">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-[11px] font-normal text-muted-foreground tabular-nums">
            {index}
          </span>
          {title}
          {note !== undefined && (
            <span className="text-xs font-normal text-muted-foreground">{note}</span>
          )}
        </span>
      }
      action={
        summary === undefined ? undefined : (
          <span className="text-xs text-muted-foreground tabular-nums">{summary}</span>
        )
      }
      contentClassName="space-y-4"
    >
      {children}
    </SettingsCard>
  );
}
