import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gunzipSync } from "node:zlib";
import { z } from "zod";

import type { FeatureFlagKey } from "@repo/analytics";

const zEvaluation = z.object({
  distinct_id: z.string(),
  person_properties: z.record(z.string(), z.string()).optional(),
});

export async function startPostHogFlagReceiver(
  evaluate: (evaluation: z.infer<typeof zEvaluation>) => Partial<Record<FeatureFlagKey, boolean>>,
) {
  const evaluations: z.infer<typeof zEvaluation>[] = [];
  /** Every other payload PostHog was sent, such as event batches, decompressed as it would be. */
  const sent: string[] = [];
  /** The flag requests' bodies as sent, before they are read as evaluations. */
  const flagRequests: string[] = [];
  async function receive(request: IncomingMessage, response: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
    const raw = Buffer.concat(chunks);
    const body = (request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString(
      "utf8",
    );

    if (new URL(request.url ?? "/", "http://127.0.0.1").pathname !== "/flags/") {
      sent.push(body);
      response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
      return;
    }

    flagRequests.push(body);
    const evaluation = zEvaluation.parse(JSON.parse(body));
    evaluations.push(evaluation);
    const flags = Object.fromEntries(
      Object.entries(evaluate(evaluation)).map(([key, enabled]) => [
        key,
        { key, enabled, variant: null },
      ]),
    );
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ flags }));
  }

  const server = createServer((request, response) => {
    void receive(request, response).catch(() => response.writeHead(400).end());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("PostHog receiver did not listen");

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evaluations,
    sent,
    flagRequests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
