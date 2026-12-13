import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { brandLinkClass } from "@repo/ui/lib/brand-link";

import { appRevision, appVersion } from "../lib/build-info.ts";
import { legalLinks } from "../lib/legal.ts";
import { CookieSettingsButton } from "./analytics-consent.tsx";

const footerLink = brandLinkClass("underline-offset-4 hover:underline");

export default function Footer({ links }: { links?: ReactNode }) {
  return (
    <footer
      data-app-chrome
      className="mt-auto border-t border-brand-chrome-border bg-brand-chrome text-brand-chrome-foreground"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-3 px-4 py-6 text-sm sm:px-6">
        <span>
          openJII Lab <span title={appRevision}>{appVersion}</span>
        </span>
        {links}
        <nav aria-label="Footer legal links" className="flex flex-wrap gap-x-4 gap-y-3">
          {legalLinks.map(({ to, label }) => (
            <Link key={to} to={to} className={footerLink}>
              {label}
            </Link>
          ))}
          <CookieSettingsButton className={footerLink} />
        </nav>
        <span>Jan IngenHousz Institute</span>
      </div>
    </footer>
  );
}
