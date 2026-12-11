import pino from "pino";
import type { LoggerOptions } from "pino";

import { redactRequestUrl } from "./redact-url.ts";

const isProduction = process.env.NODE_ENV === "production";

/** Rewrites the fields of one log line before it is written. */
export type LogPolicy = (fields: Record<string, unknown>) => Record<string, unknown>;

let policy: LogPolicy | undefined;

/**
 * Sets the policy every logger built from `pinoConfig` applies to each line's fields, the request
 * line excepted, and to the bindings a child logger adds when it is created, so it also reaches a
 * logger created after it is set. The message stays as written.
 */
export function setLogPolicy(next: LogPolicy | undefined): void {
  policy = next;
}

/**
 * pino resets the bindings formatter for children and keeps their bindings as a JSON fragment, so
 * the bindings this child added on top of its parent's are read back, and rewritten only when the
 * policy changes them.
 */
function applyPolicyToBindings(child: pino.Logger): void {
  if (!policy) return;
  const { chindingsSym } = pino.symbols;
  const self = child as unknown as Record<symbol, string>;
  const inherited = (Object.getPrototypeOf(child) as Record<symbol, string>)[chindingsSym] ?? "";
  const added = self[chindingsSym].slice(inherited.length);
  if (!added) return;
  const bindings = JSON.parse(`{${added.slice(1)}}`) as Record<string, unknown>;
  const kept = policy(bindings);
  if (JSON.stringify(kept) === JSON.stringify(bindings)) return;
  self[chindingsSym] =
    inherited +
    Object.entries(kept)
      .map(([key, value]) => `,${JSON.stringify(key)}:${JSON.stringify(value)}`)
      .join("");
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
  onChild: applyPolicyToBindings,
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
