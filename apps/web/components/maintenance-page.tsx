"use client";

import { Clock, Sprout } from "lucide-react";
import Link from "next/link";
import { useIsHydrated } from "~/hooks/useIsHydrated";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";

export function MaintenancePage() {
  const hydrated = useIsHydrated();
  const HomeLink = !hydrated || isOAuthRequestDocument() ? "a" : Link;

  return (
    <div className="bg-background fixed inset-0 flex flex-col items-center justify-center px-4 py-16">
      <div className="w-full max-w-md text-center">
        <div className="mb-8 flex justify-center">
          <div className="bg-primary/10 rounded-full p-6">
            <Clock className="text-primary h-16 w-16" />
          </div>
        </div>
        <h1 className="text-foreground mb-4 text-4xl font-bold">We&apos;ll be back soon</h1>
        <p className="text-muted-foreground mb-12 text-lg leading-relaxed">
          We&apos;re currently performing maintenance. Please check back in a little while.
        </p>
        <HomeLink
          href="/"
          className="text-primary hover:text-primary/80 inline-flex items-center gap-2 text-xl font-bold transition-colors"
        >
          <Sprout className="h-6 w-6" />
          OpenJII
        </HomeLink>
      </div>
    </div>
  );
}
