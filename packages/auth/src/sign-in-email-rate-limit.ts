import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { createHmac } from "node:crypto";
import { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { rateLimits, sql } from "@repo/database";

const sendPath = "/email-otp/send-verification-otp";
const verifyPath = "/sign-in/email-otp";
const attemptsPerWindow = 5;
const windowMs = 15 * 60 * 1000;
const emailInput = z.object({ email: z.email() });
const sendInput = emailInput.extend({ type: z.literal("sign-in") });
const verifyInput = emailInput.extend({ otp: z.string() });

export function signInEmailRateLimit(database: DatabaseInstance) {
  return {
    id: "openjii-sign-in-email-rate-limit",
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === sendPath || path === verifyPath,
          handler: createAuthMiddleware(async (ctx) => {
            const sending = ctx.path === sendPath;
            const input = (sending ? sendInput : verifyInput).safeParse(ctx.body).data;
            if (!input) return;

            const action = sending ? "send" : "verify";
            const digest = createHmac("sha256", ctx.context.secret)
              .update(`openjii/auth/sign-in-email/v1:${action}:${input.email.toLowerCase()}`)
              .digest("hex");
            const now = Date.now();
            const expired = sql`${rateLimits.lastRequest} <= ${now - windowMs}`;
            const [bucket] = await database
              .insert(rateLimits)
              .values({ key: `sign-in-email:${digest}`, count: 1, lastRequest: now })
              .onConflictDoUpdate({
                target: rateLimits.key,
                set: {
                  count: sql`case when ${expired} then 1 else least(${rateLimits.count} + 1, ${attemptsPerWindow + 1}) end`,
                  lastRequest: sql`case when ${expired} then ${now} else ${rateLimits.lastRequest} end`,
                },
              })
              .returning({ count: rateLimits.count, startedAt: rateLimits.lastRequest });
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
