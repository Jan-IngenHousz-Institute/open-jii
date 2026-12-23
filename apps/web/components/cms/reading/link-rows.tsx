import { ArrowRight } from "lucide-react";
import Link from "next/link";

import type { ReadingLink } from "./reading-parts";

interface LinkRowsProps {
  /** Without an address, a link is only its words. */
  links: (ReadingLink & { href: string | null })[];
}

/** Where to go next: links that stand on their own, each a row with an arrow. */
export function LinkRows({ links }: LinkRowsProps) {
  return (
    <ul data-link-rows="" className="border-border divide-border max-w-[52rem] divide-y border-y">
      {links.map(({ href, title, description }, index) => {
        const words = (
          <span className="min-w-0">
            <span className="block text-[1.15rem] font-semibold leading-snug tracking-[-0.01em] group-hover:underline">
              {title}
            </span>
            {description && (
              <span className="text-muted-foreground mt-0.5 block text-base">{description}</span>
            )}
          </span>
        );
        return (
          <li key={index}>
            {href ? (
              <Link
                href={href}
                className="text-foreground group grid grid-cols-[1fr_auto] items-center gap-x-5 py-[18px] no-underline"
              >
                {words}
                <ArrowRight
                  aria-hidden="true"
                  className="text-primary size-[26px] transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none"
                  strokeWidth={1.8}
                />
              </Link>
            ) : (
              <div className="py-[18px]">{words}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
