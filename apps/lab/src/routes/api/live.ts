import { createFileRoute } from "@tanstack/react-router";

// ECS also replaces tasks failing ALB checks. Both must use process liveness;
// the public /api/health readiness probe independently detects DB outages.
export const Route = createFileRoute("/api/live")({
  server: { handlers: { GET: () => Response.json({ ok: true }) } },
});
