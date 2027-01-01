import { goldButtonClass } from "@/components/gold-button";
import { PlatformLink } from "@/components/platform-link";
import type { ReactNode } from "react";

interface PlatformCtaProps {
  // Platform path the action opens, e.g. "/en-US/platform/experiments/new".
  path: string;
  children: ReactNode;
}

// Prominent "do this in openJII" call to action for task guide pages. Resolves
// the platform origin per environment and opens in a new tab via PlatformLink.
// Use at most one primary CTA per page. Registered globally in mdx-components.tsx.
export function PlatformCta({ path, children }: PlatformCtaProps) {
  return (
    <PlatformLink path={path} className={`${goldButtonClass} my-6`}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </PlatformLink>
  );
}
