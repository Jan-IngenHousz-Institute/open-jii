import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

export function ScrollRegion({
  as: Container = "section",
  label,
  className,
  children,
}: {
  as?: "section" | "div";
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const name = label?.trim();
  return (
    <Container
      role={Container === "div" && name ? "region" : undefined}
      aria-label={name || undefined}
      tabIndex={name ? 0 : undefined}
      className={cn(Container === "section" && "min-w-0 overflow-auto", className)}
    >
      {children}
    </Container>
  );
}
