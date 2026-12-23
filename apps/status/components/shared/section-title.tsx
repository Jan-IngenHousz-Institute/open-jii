import type { ReactNode } from "react";

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-foreground text-xl font-semibold leading-tight">{children}</h2>;
}
