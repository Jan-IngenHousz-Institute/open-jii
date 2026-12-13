import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} tabIndex={0} className={cn("min-w-0 overflow-auto", className)}>
      {children}
    </section>
  );
}
