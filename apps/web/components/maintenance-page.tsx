"use client";

import { Clock, Sprout } from "lucide-react";
import Link from "next/link";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";

import { useIsHydrated } from "@repo/ui/hooks/use-is-hydrated";

export function MaintenancePage() {
  const hydrated = useIsHydrated();
  const HomeLink = !hydrated || isOAuthRequestDocument() ? "a" : Link;

  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-background px-4 py-16">
      <div className="w-full max-w-md text-center">
        <div className="mb-8 flex justify-center">
          <div className="rounded-full bg-primary/10 p-6">
            <Clock className="h-16 w-16 text-primary" />
          </div>
        </div>
        <h1 className="mb-4 text-4xl font-bold text-foreground">We&apos;ll be back soon</h1>
        <p className="mb-12 text-lg leading-relaxed text-muted-foreground">
          We&apos;re currently performing maintenance. Please check back in a little while.
        </p>
        <HomeLink
          href="/"
          className="inline-flex items-center gap-2 text-xl font-bold text-primary transition-colors hover:text-primary/80"
        >
          <Sprout className="h-6 w-6" />
          OpenJII
        </HomeLink>
      </div>
    </div>
  );
}
