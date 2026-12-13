import { isCanonicalOrigin } from "../../../../common/http/origin.server.ts";
import { readConsent } from "../../core/models/analytics-consent.ts";
import { publicAnalyticsConfig } from "../../core/rules/analytics-config.server.ts";

const MAX_BODY_BYTES = 256 * 1024;
type Environment = Record<string, string | undefined>;
export async function proxyAnalytics(
  request: Request,
  path: string,
  environment: Environment,
  upstreamFetch: typeof fetch = fetch,
) {
  const response = (status: number) =>
    new Response(null, { status, headers: { "cache-control": "no-store" } });
  const token = publicAnalyticsConfig(environment).posthogKey;
  if (!token) return response(404);
  if (request.method !== "POST" || !["e", "e/"].includes(path)) return response(404);
  if (readConsent(request.headers.get("cookie") ?? "") !== "accepted") return response(403);
  const origin = request.headers.get("origin");
  if (
    origin
      ? !isCanonicalOrigin(origin, request, environment)
      : request.headers.get("sec-fetch-site") !== "same-origin"
  )
    return response(403);
  const contentType = request.headers.get("content-type")?.split(";")[0];
  if (contentType !== "application/json") return response(415);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return response(413);
  const reader = request.body?.getReader();
  if (!reader) return response(400);
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY_BYTES) {
      await reader.cancel();
      return response(413);
    }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks);
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString());
  } catch {
    return response(400);
  }
  // This is a fixed ingestion proxy, never a general URL or cookie proxy.
  const host = environment.POSTHOG_HOST || "https://eu.i.posthog.com";
  let destination: URL;
  try {
    destination = new URL(host);
  } catch {
    return response(503);
  }
  const localMock =
    environment.NODE_ENV !== "production" &&
    destination.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(destination.hostname);
  if (destination.origin !== "https://eu.i.posthog.com" && !localMock) return response(503);
  if (
    destination.username ||
    destination.password ||
    destination.pathname !== "/" ||
    destination.search ||
    destination.hash
  )
    return response(503);
  // Reject traffic for another project. SDK sends a capture-body envelope.
  if (
    !payload ||
    typeof payload !== "object" ||
    !("api_key" in payload) ||
    payload.api_key !== token
  )
    return response(400);
  try {
    const upstream = await upstreamFetch(new URL("/e/", destination), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    return upstream.ok
      ? Response.json({ status: 1 }, { headers: { "cache-control": "no-store" } })
      : response(502);
  } catch {
    return response(502);
  }
}
