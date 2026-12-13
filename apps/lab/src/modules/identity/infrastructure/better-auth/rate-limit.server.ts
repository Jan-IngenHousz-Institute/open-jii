import type { BetterAuthOptions } from "better-auth";
import { and, inArray, lt, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { isIP } from "node:net";

import type { Database } from "../../../../db/client.server.ts";
import { authRateLimits } from "../../../../db/schema.ts";

// CloudFront creates this header from its viewer connection. Origin access must
// stay restricted to our distribution (ALB prefix list + secret origin header).
export function cloudFrontViewerIp(headers: Headers): string | null {
  const value = headers.get("cloudfront-viewer-address") ?? "";
  const separator = value.lastIndexOf(":");
  if (separator <= 0) return null;
  const port = value.slice(separator + 1);
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
  const host = value.slice(0, separator);
  const bracketed = host.startsWith("[") && host.endsWith("]");
  const ip = bracketed ? host.slice(1, -1) : host;
  const version = ip.includes(":") ? 6 : 4;
  if ((bracketed && version !== 6) || isIP(ip) !== version) return null;
  return ip;
}
export function prepareAuthRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  // Always replace the private header. Never fall back to XFF, X-Real-IP,
  // caller-supplied private headers or a changing source port.
  headers.delete("x-jii-client-ip");
  const ip = cloudFrontViewerIp(headers);
  if (ip) headers.set("x-jii-client-ip", ip);
  // The server adapter's request may be a different Request class, which
  // undici refuses to clone; rebuild from plain fields instead.
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
    init.duplex = "half";
  }
  return new Request(request.url, init);
}

export function rateLimitResponse(retry: string | null) {
  return Response.json(
    { message: "Too many requests. Please try again later." },
    {
      status: 429,
      headers: {
        "Retry-After": retry && /^\d+$/.test(retry) ? retry : "60",
        "Cache-Control": "no-store",
      },
    },
  );
}

export function authRateLimit(db: Database) {
  return {
    enabled: true,
    window: 60,
    max: 300,
    customRules: {
      "/sign-in/*": { window: 60, max: 60 },
      "/callback/*": { window: 60, max: 120 },
      "/openjii-return": { window: 60, max: 120 },
      "/connect/openjii/*": { window: 60, max: 10 },
    },
    // Keep consume as one conditional upsert. Built-in database storage reads first.
    customStorage: {
      async consume(key: string, rule: { window: number; max: number }) {
        const hashedKey = createHash("sha256").update(key).digest("hex");
        const now = sql`statement_timestamp()`;
        const expiresAt = sql`${now} + ${rule.window} * interval '1 second'`;
        const expired = sql`${authRateLimits.expiresAt} <= ${now}`;
        const rows = await db
          .insert(authRateLimits)
          .values({
            key: hashedKey,
            count: 1,
            expiresAt,
          })
          .onConflictDoUpdate({
            target: authRateLimits.key,
            set: {
              count: sql`CASE WHEN ${expired} THEN 1 ELSE ${authRateLimits.count} + 1 END`,
              expiresAt: sql`CASE WHEN ${expired} THEN ${expiresAt} ELSE ${authRateLimits.expiresAt} END`,
            },
            // PostgreSQL evaluates this predicate on the locked current row,
            // including updates committed by a competing task.
            setWhere: sql`${expired} OR ${authRateLimits.count} < ${rule.max}`,
          })
          .returning({ count: authRateLimits.count });
        // Cleanup is housekeeping: only accepted requests prune, and a
        // transient cleanup error cannot change the committed decision.
        if (rows.length) {
          try {
            const stale = lt(authRateLimits.expiresAt, sql`${now} - interval '1 day'`);
            await db
              .delete(authRateLimits)
              .where(
                and(
                  stale,
                  inArray(
                    authRateLimits.key,
                    db
                      .select({ key: authRateLimits.key })
                      .from(authRateLimits)
                      .where(stale)
                      .limit(20),
                  ),
                ),
              );
          } catch {
            console.warn("auth_rate_limit_cleanup_failed");
          }
        }
        return {
          allowed: rows.length === 1,
          retryAfter: rows.length ? null : rule.window,
        };
      },
    },
  } satisfies NonNullable<BetterAuthOptions["rateLimit"]>;
}
