import type { ReactNode } from "react";

interface ReadingLayoutProps {
  /** What stands beside the text on a wide screen and before it on a narrow one. */
  aside?: ReactNode;
  children: ReactNode;
}

/** The two columns below the opening of a reading page. */
export function ReadingLayout({ aside, children }: ReadingLayoutProps) {
  return (
    <div className="public-wrap grid gap-x-[clamp(40px,6vw,96px)] gap-y-8 pb-[var(--public-band)] pt-[clamp(40px,5vw,72px)] min-[1000px]:grid-cols-[17rem_minmax(0,1fr)]">
      <div className="min-w-0 empty:hidden min-[1000px]:empty:block">{aside}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
