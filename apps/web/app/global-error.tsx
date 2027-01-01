"use client";

import { useErrorTheme } from "@/components/error-theme";
import { PublicSite } from "@/components/public-site/public-site";
import { useEffect } from "react";
import { MaintenancePage } from "~/components/maintenance-page";
import { loadPostHog } from "~/lib/posthog-client";

import { inter } from "@repo/theme/fonts/inter";

import "./globals.css";

function preferredScheme() {
  try {
    const theme = window.localStorage.getItem("theme");
    if (theme === "light" || theme === "dark") return theme;
  } catch {
    // Follow the system when storage is disabled.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Top-level error boundary and last-resort safety net. Catches errors that
 * escape the segment-level `error.tsx` boundaries, including failures in the
 * root layout. It must render its own <html>/<body> as it replaces the root
 * layout. (Errors thrown in `generateMetadata` are not caught by any boundary —
 * those are handled at the source via `safeMetadata`.)
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error("Unhandled application error:", error);
    void loadPostHog().then((posthog) =>
      posthog.captureException(error, { boundary: "global", digest: error.digest }),
    );
  }, [error]);

  if (!useErrorTheme()) {
    return (
      <html className={inter.variable} lang="en">
        <body className="h-full">
          <MaintenancePage standalone />
        </body>
      </html>
    );
  }
  const scheme = preferredScheme();
  return (
    <html className={`${inter.variable} ${scheme}`} lang="en" style={{ colorScheme: scheme }}>
      <body>
        <PublicSite>
          <main className="error-page min-h-svh">
            <MaintenancePage standalone launched />
          </main>
        </PublicSite>
      </body>
    </html>
  );
}
