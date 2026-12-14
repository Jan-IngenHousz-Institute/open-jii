import { randomUUID } from "node:crypto";
import type { Options } from "pino-http";

import { pinoConfig } from "@repo/analytics";

export const backendPinoHttpOptions: Options = {
  ...pinoConfig,
  name: "backend",
  autoLogging: false,
  // Keep the load balancer's trace ID across tasks, log lines and error reports.
  genReqId: (request) => {
    const traceId = request.headers["x-amzn-trace-id"];
    return typeof traceId === "string" ? traceId : randomUUID();
  },
};
