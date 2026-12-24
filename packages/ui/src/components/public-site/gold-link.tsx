import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../button";

export const publicButtonClass =
  "h-auto min-h-12 rounded-lg border-[1.5px] px-[22px] pb-1.5 pt-2 text-[1em] font-semibold leading-tight focus-visible:border-current focus-visible:ring-0 focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-ring focus-visible:outline-solid";

/** The gold button of the header and the footer, for the one thing a visitor should do next. */
export function GoldLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button
      asChild
      className={cn(
        publicButtonClass,
        "border-brand-accent bg-brand-accent text-brand-chrome hover:bg-brand-accent/90 focus-visible:outline-brand-accent focus-visible:border-brand-chrome no-underline",
        className,
      )}
    >
      <Link href={href}>{children}</Link>
    </Button>
  );
}
