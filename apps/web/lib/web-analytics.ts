import { z } from "zod";

import { AnalyticsClient } from "@repo/analytics/browser/client";
import { defineEvents } from "@repo/analytics/browser/shape-event";

import { env } from "../env";
import { routeShape } from "./navigation-timing";

const events = defineEvents({
  platform_navigation: z.object({
    route: z.string(),
    navigation_type: z.string(),
    committed_ms: z.number(),
    settled_ms: z.number(),
  }),
});

export function createWebAnalytics(key = env.NEXT_PUBLIC_POSTHOG_KEY ?? "") {
  return new AnalyticsClient({
    key,
    environment: env.NEXT_PUBLIC_ENVIRONMENT,
    service: "web",
    routeTemplate: routeShape,
    events,
    load: async () => new (await import("posthog-js")).PostHog(),
  });
}
