import pino from "pino";
import type { LoggerOptions } from "pino";

import { redactRequestUrl } from "./redact-url.ts";

const isProduction = process.env.NODE_ENV === "production";

/** Rewrites the fields of one log line before it is written. */
export type LogPolicy = (fields: Record<string, unknown>) => Record<string, unknown>;

let policy: LogPolicy | undefined;

/**
 * Sets the policy every logger built from `pinoConfig` applies to each line's fields, the request
 * line excepted, so it also reaches a logger created after it is set. The message stays as written.
 */
export function setLogPolicy(next: LogPolicy | undefined): void {
  policy = next;
}

export const pinoConfig: LoggerOptions = {
  level: process.env.LOG_LEVEL ?? "info",
  // In production, we want raw JSON for CloudWatch.
  // In development, we want readable logs.
  transport: !isProduction
    ? {
        target: "pino-pretty",
        options: {
          colorize: true,
          singleLine: false,
        },
      }
    : undefined,
  formatters: {
    log: (fields) => (policy ? policy(fields) : fields),
  },
  serializers: {
    req: (req: Request & { id: string }) => ({
      id: req.id,
      method: req.method,
      url: redactRequestUrl(req.url),
    }),
    error: (e: unknown): string | Record<string, unknown> => {
      if (typeof e === "string") {
        return e;
      }

      if (e instanceof Error) {
        return {
          type: e.constructor.name,
          message: e.message,
          stack: e.stack,
        };
      }

      return String(e);
    },
  },
};

// Export a pre-configured instance for general usage (Next.js, scripts, etc.)
export const logger = pino(pinoConfig);
