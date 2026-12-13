import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

interface KbdProps extends ComponentPropsWithoutRef<"kbd"> {
  children: ReactNode;
  variant?: "compact" | "outlined";
}

export function Kbd({ variant, className, children, ...rest }: KbdProps) {
  return (
    <kbd
      className={cn(
        variant === "outlined"
          ? "rounded border bg-muted px-2 py-1 text-xs"
          : "bg-muted text-muted-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center rounded px-1 font-mono text-[11px] font-medium",
        className,
      )}
      {...rest}
    >
      {children}
    </kbd>
  );
}
