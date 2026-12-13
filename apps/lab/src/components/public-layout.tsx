import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";
import { ThemeToggle } from "@repo/ui/components/theme";

import { navigationCopy as copy } from "../lib/marketing-content.ts";
import Footer from "./Footer.tsx";
import { OpenJiiLogo } from "./openjii-logo.tsx";

// Public pages share the openJII chrome. Private asset URLs stay unchanged.
export function PublicLayout({
  children,
  navigation,
  showAppLink = true,
}: {
  children: ReactNode;
  navigation?: ReactNode;
  showAppLink?: boolean;
}) {
  return (
    <>
      <a
        href="#public-content"
        className="sr-only fixed top-2 left-2 z-[60] rounded bg-background p-3 text-foreground focus:not-sr-only"
      >
        {copy.skip}
      </a>
      <header
        data-app-chrome
        className="sticky top-0 z-50 border-b border-brand-chrome-border bg-brand-chrome text-brand-chrome-foreground"
      >
        <nav
          aria-label="Public navigation"
          className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center gap-3 px-4 py-2 sm:px-6"
        >
          <Link
            to="/"
            aria-label={copy.homeLabel}
            className="mr-auto flex min-w-0 items-center gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-accent"
          >
            <OpenJiiLogo gold />
            <span className="text-sm font-medium">{copy.product}</span>
          </Link>
          <div className="order-last flex w-full flex-wrap gap-x-6 gap-y-2 border-t border-brand-chrome-border pt-3 pb-1 text-sm sm:order-none sm:w-auto sm:border-0 sm:p-0">
            <Link
              to="/equipment"
              className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-brand-accent"
            >
              {copy.equipment}
            </Link>
            <Link
              to="/about"
              className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-brand-accent"
            >
              {copy.about}
            </Link>
            <Link
              to="/how-it-works"
              className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-brand-accent"
            >
              {copy.howItWorks}
            </Link>
            <Link
              to="/contact"
              className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-brand-accent"
            >
              {copy.contact}
            </Link>
            {navigation}
          </div>
          <ThemeToggle className="hover:bg-transparent hover:text-brand-accent focus-visible:border-brand-accent focus-visible:ring-brand-accent/50 dark:hover:bg-transparent" />
          {showAppLink && (
            <Button
              asChild
              size="sm"
              variant="ghost"
              className="hover:bg-brand-chrome-accent hover:text-brand-accent focus-visible:ring-brand-accent/50"
            >
              <Link to="/dashboard" preload={false}>
                {copy.openLab}
              </Link>
            </Button>
          )}
        </nav>
      </header>
      <div id="public-content" className="flex flex-1 flex-col" tabIndex={-1}>
        {children}
      </div>
      <Footer />
    </>
  );
}
