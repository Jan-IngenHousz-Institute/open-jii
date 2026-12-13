"use client";

import { modifierLabel } from "@/lib/platform";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { useIsHydrated } from "@repo/ui/hooks/use-is-hydrated";
import { cn } from "@repo/ui/lib/utils";

interface KbdProps extends ComponentPropsWithoutRef<"kbd"> {
  children: ReactNode;
}

export function Kbd({ className, children, ...rest }: KbdProps) {
  return (
    <kbd
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center rounded px-1 font-mono text-[11px] font-medium",
        className,
      )}
      {...rest}
    >
      {children}
    </kbd>
  );
}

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
