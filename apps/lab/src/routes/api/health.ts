import { createFileRoute } from "@tanstack/react-router";

import { database } from "../../db/client.server.ts";
import { appRevision, appVersion } from "../../lib/build-info.ts";
export async function health() {
  let reachable = false;
  try {
    await database().client`select 1`;
    reachable = true;
  } catch {
    /* Report availability without exposing connection details. */
  }
  return Response.json(
    { ok: true, db: reachable, version: appVersion, revision: appRevision },
    { status: reachable ? 200 : 503 },
  );
}
export const Route = createFileRoute("/api/health")({
  server: { handlers: { GET: health } },
});
