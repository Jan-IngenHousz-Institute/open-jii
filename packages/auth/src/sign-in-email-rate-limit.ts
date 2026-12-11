import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { createHmac } from "node:crypto";
import { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { lte, signInEmailRateLimits, sql } from "@repo/database";

const verifyPath = "/sign-in/email-otp";
const attemptsPerWindow = 5;
const windowMs = 15 * 60 * 1000;
const emailInput = z.object({ email: z.email() });
const sendInput = emailInput.extend({
  type: z.enum(["sign-in", "email-verification", "forget-password"]),
});
const inputByPath = new Map([
  ["/email-otp/send-verification-otp", sendInput],
  ["/email-otp/request-password-reset", emailInput],
  ["/forget-password/email-otp", emailInput],
  [verifyPath, emailInput.extend({ otp: z.string() })],
] satisfies [string, typeof emailInput][]);

export function signInEmailRateLimit(database: DatabaseInstance) {
  return {
    id: "openjii-sign-in-email-rate-limit",
    hooks: {
      before: [
        {
          matcher: ({ path }) => inputByPath.has(path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const sending = ctx.path !== verifyPath;
            const input = inputByPath.get(ctx.path)?.safeParse(ctx.body).data;
            if (!input) return;

            const action = sending ? "send" : "verify";
            const digest = createHmac("sha256", ctx.context.secret)
              .update(`openjii/auth/sign-in-email/v1:${action}:${input.email.toLowerCase()}`)
              .digest("hex");
            const now = Date.now();
            const cutoff = now - windowMs;
            const expired = lte(signInEmailRateLimits.startedAt, cutoff);
            const [bucket] = await database
              .insert(signInEmailRateLimits)
              .values({ key: digest, count: 1, startedAt: now })
              .onConflictDoUpdate({
                target: signInEmailRateLimits.key,
                set: {
                  count: sql`case when ${expired} then 1 else least(${signInEmailRateLimits.count} + 1, ${attemptsPerWindow + 1}) end`,
                  startedAt: sql`case when ${expired} then ${now} else ${signInEmailRateLimits.startedAt} end`,
                },
              })
              .returning({
                count: signInEmailRateLimits.count,
                startedAt: signInEmailRateLimits.startedAt,
              });
            if (bucket.count === 1) {
              await database.delete(signInEmailRateLimits).where(expired);
            }
            if (bucket.count <= attemptsPerWindow) return;

            const retryAfter = String(Math.ceil((bucket.startedAt + windowMs - now) / 1000));
            const message = sending
              ? "Too many sign-in codes requested"
              : "Too many sign-in attempts";
            throw new APIError("TOO_MANY_REQUESTS", { message }, { "Retry-After": retryAfter });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
