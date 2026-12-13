import { createFileRoute } from "@tanstack/react-router";

import { securityText } from "../../common/http/security-txt.server.ts";

export const Route = createFileRoute("/.well-known/security.txt")({
  server: { handlers: { GET: () => securityText(process.env) } },
});
