// Production-mode fixtures use real canonical origins. Only the local TLS stub may receive requests.
const local = process.env.OPENJII_FIXTURE_URL ? new URL(process.env.OPENJII_FIXTURE_URL) : null;
if (local && (local.protocol !== "https:" || local.hostname !== "127.0.0.1"))
  throw new Error("Expected the local HTTPS session fixture");
const upstream = process.env.OPENJII_AUTH_URL;
const fetchLocal = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  if (!local || !upstream || typeof input !== "string" || !input.startsWith(`${upstream}/`))
    throw new Error("Unexpected request from the hosted fixture");
  return fetchLocal(local.origin + input.slice(upstream.length), { ...options, redirect: "error" });
};
