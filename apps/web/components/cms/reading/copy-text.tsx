"use client";

import { useEffect, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

const RESET_AFTER = 2000;

interface CopyTextProps {
  value: string;
  label: string;
  /** What a screen reader says for a short label. It starts with the same word. */
  spokenLabel?: string;
  className?: string;
}

/** A button that copies a text and says so in its own place. Absent without scripts. */
export function CopyText({ value, label, spokenLabel, className }: CopyTextProps) {
  const { t } = useTranslation("publicSite");
  const [outcome, setOutcome] = useState<"copied" | "copyFailed" | null>(null);

  useEffect(() => {
    if (!outcome) return;
    const timer = setTimeout(() => setOutcome(null), RESET_AFTER);
    return () => clearTimeout(timer);
  }, [outcome]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setOutcome("copied");
    } catch {
      setOutcome("copyFailed");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={outcome ? undefined : spokenLabel}
        className={cn("cursor-pointer [@media(scripting:none)]:hidden", className)}
      >
        {outcome ? t(`reading.${outcome}`) : label}
      </button>
      <span role="status" className="sr-only">
        {outcome && t(`reading.${outcome}`)}
      </span>
    </>
  );
}
