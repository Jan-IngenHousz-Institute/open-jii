import { createFileRoute } from "@tanstack/react-router";

import { proxyAnalytics } from "../../modules/analytics/infrastructure/adapters/posthog-ingest.server.ts";

export const Route = createFileRoute("/ingest/$")({
  server: {
    handlers: {
      POST: ({ request, params }) => proxyAnalytics(request, params._splat ?? "", process.env),
    },
  },
});
