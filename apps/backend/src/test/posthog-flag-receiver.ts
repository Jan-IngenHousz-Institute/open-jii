import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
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
  async function receive(request: IncomingMessage, response: ServerResponse) {
    if (new URL(request.url ?? "/", "http://127.0.0.1").pathname !== "/flags/") {
      response.writeHead(404).end();
      return;
    }

    let body = "";
    for await (const chunk of request.setEncoding("utf8")) {
      body += z.string().parse(chunk);
    }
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
