import { createServerFn } from "@tanstack/react-start";

import { publicAnalyticsConfig } from "../core/rules/analytics-config.server.ts";

// Public configuration only. No session, credentials or analytics capture.
export const getAnalyticsConfiguration = createServerFn({
  method: "GET",
}).handler(() => publicAnalyticsConfig(process.env));
