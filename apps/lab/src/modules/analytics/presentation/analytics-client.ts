import { AnalyticsClient } from "@repo/analytics/browser/client";
import type { Environment } from "@repo/analytics/browser/consent";

import { analyticsPage, analyticsEvents } from "../core/models/analytics-events.ts";
import type { AnalyticsEvent, AnalyticsProperties } from "../core/models/analytics-events.ts";

export function createLabClient(key: string, environment: Environment) {
  return new AnalyticsClient({
    key,
    environment,
    service: "lab",
    routeTemplate: analyticsPage,
    events: analyticsEvents,
    load: async () => new (await import("posthog-js")).PostHog(),
  });
}

let browserClient: ReturnType<typeof createLabClient> | undefined;
export function connectLab(client: ReturnType<typeof createLabClient>) {
  browserClient = client;
  const disconnect = client.connect();
  return () => {
    browserClient = undefined;
    disconnect();
  };
}

export function captureAnalytics<K extends AnalyticsEvent>(
  event: K,
  properties: AnalyticsProperties<K>,
) {
  browserClient?.capture(event, properties);
}

export function forgetLabUser() {
  browserClient?.setUser(null);
}
