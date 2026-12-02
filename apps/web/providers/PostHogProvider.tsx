"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { PostHog } from "posthog-js";
import type { ReactNode } from "react";
import { Suspense, useEffect, useState } from "react";

import { env } from "../env";
import { getConsentStatus } from "../lib/cookie-consent";
import { hasOAuthRequestInUrl } from "../lib/oauth-request-url";
import { loadPostHog } from "../lib/posthog-client";
import { POSTHOG_CLIENT_CONFIG } from "../lib/posthog-config";
import { PostHogContext } from "./posthog-context";

/**
 * PostHog provider component that initializes the PostHog client
 * Should be placed at the root of the application to ensure tracking works
 * Implements cookie consent management to comply with GDPR
 *
 * @example
 * ```tsx
 * <PostHogProvider>
 *   <App />
 * </PostHogProvider>
 * ```
 */
export function PostHogProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<PostHog | null>(null);

  return (
    <PostHogContext.Provider value={client}>
      {!client && (
        <Suspense fallback={null}>
          <PostHogInitializer onLoad={setClient} />
        </Suspense>
      )}
      {children}
    </PostHogContext.Provider>
  );
}

function PostHogInitializer({ onLoad }: { onLoad: (client: PostHog) => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const posthogKey = env.NEXT_PUBLIC_POSTHOG_KEY;

    // Skip initialization if no valid key
    if (
      !posthogKey ||
      posthogKey.startsWith("phc_0000") ||
      hasOAuthRequestInUrl(new URL(window.location.href))
    ) {
      return;
    }

    let cancelled = false;
    void loadPostHog().then((posthog) => {
      if (cancelled || hasOAuthRequestInUrl(new URL(window.location.href))) return;

      if (!posthog.__loaded) {
        // Get consent status from cookie
        const consentStatus = getConsentStatus();

        // Initialize PostHog with cookieless mode enabled by default
        // This ensures no cookies are set until user consents
        posthog.init(posthogKey, {
          ...POSTHOG_CLIENT_CONFIG,
          cookieless_mode: "on_reject", // Don't set cookies until opt-in
          persistence: consentStatus === "accepted" ? "localStorage+cookie" : "memory", // Use memory-only persistence until consent
          opt_out_capturing_by_default: consentStatus !== "accepted", // Don't capture events until consent
        });
      }
      onLoad(posthog);
    });
    return () => {
      cancelled = true;
    };
  }, [pathname, searchParams, onLoad]);

  return null;
}
