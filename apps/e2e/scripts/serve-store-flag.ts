import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";

import { seedEmail } from "../helpers.ts";

const host = new URL(process.env.POSTHOG_HOST ?? "");
if (host.hostname !== "127.0.0.1") throw new Error("The flag fixture requires loopback");
const key = "store-experiment-reads";

async function flags(request: IncomingMessage) {
  const raw = await buffer(request);
  const body = request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
  const { distinct_id } = JSON.parse(body.toString()) as { distinct_id: string };
  const enabled = distinct_id === seedEmail;
  return { flags: { [key]: { key, enabled, variant: null } } };
}

createServer((request, response) => {
  if (!request.url?.startsWith("/flags/")) return response.end("{}");
  flags(request).then(
    (result) =>
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result)),
    () => response.writeHead(400).end(),
  );
}).listen(Number(host.port), host.hostname);
