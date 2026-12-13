import { createFileRoute } from "@tanstack/react-router";

import { auth } from "../../../modules/identity/infrastructure/better-auth/auth.server.ts";
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => auth().handler(request),
      POST: ({ request }) => auth().handler(request),
    },
  },
});
