import type { ReactNode } from "react";

/** Leave room for the barley that rises above the footer. */
export function PublicNextStep({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="public-wrap flex flex-wrap items-center justify-between gap-x-12 gap-y-6 pb-[calc(var(--public-band)*1.25)] pt-[var(--public-band)]">
      <h2 className="text-[clamp(2rem,1.3rem+2.7vw,3.75rem)] leading-[1.1]">{title}</h2>
      {children}
    </div>
  );
}
