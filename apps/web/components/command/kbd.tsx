"use client";

import { modifierLabel } from "@/lib/platform";

import { Kbd } from "@repo/ui/components/kbd";
import { useIsHydrated } from "@repo/ui/hooks/use-is-hydrated";
import { cn } from "@repo/ui/lib/utils";

interface KbdSequenceProps {
  keys: string[];
  className?: string;
}

export function KbdSequence({ keys, className }: KbdSequenceProps) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {keys.map((key, i) => (
        <Kbd key={`${key}-${i}`}>{key}</Kbd>
      ))}
    </span>
  );
}

export function useModifierKey() {
  return useIsHydrated() ? modifierLabel() : "⌘";
}

export function CommandKHint({ className }: { className?: string }) {
  const mod = useModifierKey();
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      <Kbd>{mod}</Kbd>
      <Kbd>K</Kbd>
    </span>
  );
}
