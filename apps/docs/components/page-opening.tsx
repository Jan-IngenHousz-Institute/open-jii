import type { ReactNode } from "react";

interface PageOpeningProps {
  title: string;
  children: ReactNode;
}

/** The colored top of a landing page, as on the public website. */
export function PageOpening({ title, children }: PageOpeningProps) {
  return (
    <div className="bg-public-teal text-brand-chrome-foreground [--color-fd-ring:var(--brand-accent)]">
      <div className="public-wrap pb-[clamp(40px,6vw,84px)] pt-[clamp(32px,5vw,72px)]">
        <h1 className="max-w-[15em] text-[clamp(2.25rem,1.5rem+3.5vw,4.25rem)] leading-[1.05] tracking-tight">
          {title}
        </h1>
        <div className="mt-[22px] max-w-[62ch] text-xl leading-[1.4]">{children}</div>
      </div>
    </div>
  );
}
