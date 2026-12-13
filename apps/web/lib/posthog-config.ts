import type { CaptureResult } from "posthog-js";

import {
  FEATURE_FLAGS,
  FEATURE_FLAG_DEFAULTS,
  createPostHogClientConfig,
  createPostHogServerConfig,
  dropEveryEvent,
} from "@repo/analytics";
import type { FeatureFlagKey, PostHogService } from "@repo/analytics";

import { env } from "../env";

/**
 * Re-export feature flags for backward compatibility
 */
export { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS };
export type { FeatureFlagKey };

const service: PostHogService = "web";

// A build on a developer's machine still loads flags, but sends PostHog nothing.
export const isDeployedBuild = env.NEXT_PUBLIC_ENVIRONMENT !== "local";

// One PostHog project serves dev and prod, so every event names the environment it came from.
export const tagEnvironment = (event: CaptureResult | null) =>
  event === null
    ? null
    : {
        ...event,
        properties: {
          ...event.properties,
          environment: env.NEXT_PUBLIC_ENVIRONMENT,
          service,
        },
      };

/**
 * PostHog client configuration for browser
 * Uses reverse proxy at /ingest to avoid ad blockers
 */
export const POSTHOG_CLIENT_CONFIG = createPostHogClientConfig(
  "/ingest",
  env.NEXT_PUBLIC_POSTHOG_UI_HOST,
  {
    debug: false,
    before_send: isDeployedBuild ? tagEnvironment : dropEveryEvent,
  },
);

/**
 * PostHog server configuration for Node.js
 */
export const POSTHOG_SERVER_CONFIG = createPostHogServerConfig(env.NEXT_PUBLIC_POSTHOG_HOST, {
  flushAt: 20,
  flushInterval: 10000,
  before_send: isDeployedBuild ? undefined : dropEveryEvent,
});
