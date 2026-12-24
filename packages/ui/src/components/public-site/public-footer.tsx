import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import "../../styles/public-chrome.css";
import { Barley } from "./barley";
import { GoldLink } from "./gold-link";

export const footerLinkClass =
  "rounded-sm hover:text-brand-accent hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-brand-accent";

/** Words of the footer. The website marks its own for the editors' preview with `attributes`. */
interface FooterText {
  text: string;
  attributes?: object | null;
}

interface FooterEntry {
  id: string;
  label: string;
  /** Left out for something that is only read, such as an address. */
  href?: string | null;
  attributes?: object | null;
}

export interface PublicFooterProps {
  logo: string;
  about?: FooterText;
  /** Left out for someone who is signed in. */
  action?: { href: string; label: string };
  lists: { id: string; title?: FooterText; entries: FooterEntry[] }[];
  linksLabel: string;
  newsletter?: ReactNode;
  copyright?: FooterText;
  /** The small links beside the copyright, as elements with `footerLinkClass`. */
  smallLinks: ReactNode;
}

/** The footer of the public website and of the documentation. */
export function PublicFooter({
  logo,
  about,
  action,
  lists,
  linksLabel,
  newsletter,
  copyright,
  smallLinks,
}: PublicFooterProps) {
  return (
    <footer className="public-footer text-brand-chrome-foreground pointer-events-none relative">
      <Barley />
      <div className="from-public-teal to-brand-chrome bg-linear-to-b pointer-events-auto pb-8 pt-6">
        <div className="public-wrap wrap-anywhere">
          <div className="grid gap-x-[clamp(32px,6vw,96px)] gap-y-11 min-[900px]:grid-cols-3">
            <div className="grid content-start justify-items-start gap-5">
              <Image
                src={logo}
                alt="openJII"
                width={150}
                height={44}
                className="h-auto w-[150px]"
              />
              {about && (
                <p className="max-w-[36ch]" {...about.attributes}>
                  {about.text}
                </p>
              )}
              {action && <GoldLink href={action.href}>{action.label}</GoldLink>}
            </div>

            <nav aria-label={linksLabel} className="grid grid-cols-2 gap-7 empty:hidden">
              {lists.map(({ id, title, entries }) => {
                if (entries.length === 0) return null;
                return (
                  <div key={id}>
                    {title && (
                      <h2
                        className="mb-2 text-[1.1875rem] font-semibold leading-tight"
                        {...title.attributes}
                      >
                        {title.text}
                      </h2>
                    )}
                    <ul>
                      {entries.map((entry) => (
                        <li key={entry.id} {...entry.attributes}>
                          {entry.href ? (
                            <Link
                              href={entry.href}
                              className={cn("inline-block py-1.5", footerLinkClass)}
                            >
                              {entry.label}
                            </Link>
                          ) : (
                            <span className="inline-block py-1.5">{entry.label}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </nav>

            {newsletter}
          </div>

          <div className="border-brand-chrome-foreground/30 text-brand-chrome-foreground/85 mt-[52px] flex flex-wrap gap-x-7 gap-y-1.5 border-t pt-5 text-base">
            {copyright && <span {...copyright.attributes}>{copyright.text}</span>}
            {smallLinks}
          </div>
        </div>
      </div>
    </footer>
  );
}
