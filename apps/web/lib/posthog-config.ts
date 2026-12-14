import { createPostHogServerConfig, dropEveryEvent } from "@repo/analytics";

import { env } from "../env";

export const isDeployedBuild = env.NEXT_PUBLIC_ENVIRONMENT !== "local";

export const POSTHOG_SERVER_CONFIG = createPostHogServerConfig(env.NEXT_PUBLIC_POSTHOG_HOST, {
  flushAt: 20,
  flushInterval: 10000,
  before_send: isDeployedBuild ? undefined : dropEveryEvent,
});
