// Loopback PostHog stand-in: store-experiment-reads and external-agent-access on, events dropped.
// node flag-stub.mjs --port 4820   (FLAGS_OFF=key,... turns flags off)
import { createServer } from "node:http";

const OFF = (process.env.FLAGS_OFF ?? "").split(",");
const ON = ["store-experiment-reads", "external-agent-access"].filter((k) => !OFF.includes(k));
export const flagRequests = [];

export function startFlagStub(port = 0) {
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    const path = new URL(req.url, "http://loopback").pathname;
    flagRequests.push({ at: Date.now(), path });
    res.writeHead(200, { "content-type": "application/json" });
    if (/^\/(flags|decide)/.test(path)) {
      const flags = Object.fromEntries(
        ON.map((key) => [
          key,
          {
            key,
            enabled: true,
            variant: null,
            reason: { code: "condition_match" },
            metadata: { id: 1, version: 1, payload: null },
          },
        ]),
      );
      res.end(
        JSON.stringify({
          flags,
          featureFlags: Object.fromEntries(ON.map((k) => [k, true])),
          featureFlagPayloads: {},
          errorsWhileComputingFlags: false,
          requestId: "eval-stub",
        }),
      );
      return;
    }
    res.end("{}");
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf("--port");
  const server = await startFlagStub(i > 0 ? Number(process.argv[i + 1]) : 4820);
  console.log(`flag stub on 127.0.0.1:${server.address().port}`);
}
