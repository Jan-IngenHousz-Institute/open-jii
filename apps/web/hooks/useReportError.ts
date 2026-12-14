"use client";

import { useEffect } from "react";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";
import { createWebAnalytics } from "~/lib/web-analytics";
import { usePostHog } from "~/providers/posthog-context";

export function useReportError(error: Error & { digest?: string }, boundary: string) {
  const client = usePostHog();
  useEffect(() => {
    if (isOAuthRequestDocument()) return;
    // The global boundary replaces the layout and its provider.
    const analytics = client ?? createWebAnalytics();
    const disconnect = client ? undefined : analytics.connect();
    analytics.captureException(error, {
      boundary,
      ...(error.digest ? { digest: error.digest } : {}),
    });
    return disconnect;
  }, [client, error, boundary]);
}
