import { PostHog } from "posthog-js";
import { beforeEach, vi } from "vitest";
import { createWebAnalytics } from "~/lib/web-analytics";
import { usePostHog } from "~/providers/posthog-context";

import type { fakeSdk } from "@repo/analytics/testing";

export const posthog = new PostHog() as unknown as ReturnType<typeof fakeSdk>;

export function setupAnalytics() {
  const client = createWebAnalytics("phc_fixture");
  beforeEach(async () => {
    for (const suffix of ["", "_out_at", "_accepted_at"]) {
      document.cookie = "openjii_analytics_consent_local" + suffix + "=; Max-Age=0; Path=/";
    }
    vi.mocked(usePostHog).mockReturnValue(client);
    const disconnect = client.connect();
    await vi.dynamicImportSettled();
    return () => {
      vi.mocked(usePostHog).mockReturnValue(null);
      disconnect();
      client.setUser(null);
    };
  });
  return client;
}
