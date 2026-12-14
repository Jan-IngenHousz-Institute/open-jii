import { toNodeHandler } from "better-auth/node";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { z } from "zod";

import { db, eq, sessions, users } from "@repo/database";

import { AUTH_CLIENT_NETWORK_KEY_HEADER, sharedAuthOptions } from "./options.ts";
import { auth } from "./server.ts";

const sessionResponse = z.object({
  session: z.object({ ipAddress: z.string().nullable() }),
  user: z.object({ id: z.string() }),
});

it("keeps client network keys out of stored and API-key sessions over HTTP", async () => {
  const handle = toNodeHandler(auth);
  await using server = createServer((incoming, outgoing) => {
    void handle(incoming, outgoing);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The auth server has no port");
  const authUrl = `http://127.0.0.1:${address.port}${sharedAuthOptions.basePath}`;

  const email = `${randomUUID()}@example.com`;
  const [user] = await db
    .insert(users)
    .values({ name: "Session researcher", email, emailVerified: true })
    .returning({ id: users.id });
  const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  const networkKey = "fd12:3456:789a:bcde:f012:3456:789a:bcde";
  const networkHeaders = { [AUTH_CLIENT_NETWORK_KEY_HEADER]: networkKey };

  const signIn = await fetch(`${authUrl}/sign-in/email-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", ...networkHeaders },
    body: JSON.stringify({ email, otp }),
  });
  expect(signIn.status).toBe(200);
  expect(
    await db
      .select({ ipAddress: sessions.ipAddress })
      .from(sessions)
      .where(eq(sessions.userId, user.id)),
  ).toEqual([{ ipAddress: "" }]);

  const { key } = await auth.api.createApiKey({
    body: { name: "Session test key", userId: user.id },
  });
  async function getApiKeySession(headers: Record<string, string>) {
    const response = await fetch(`${authUrl}/get-session`, {
      headers: { "x-api-key": key, ...headers },
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(networkKey);
    return sessionResponse.parse(JSON.parse(text));
  }

  const sessionWithoutKey = await getApiKeySession({});
  expect(sessionWithoutKey.user.id).toBe(user.id);
  expect(await getApiKeySession(networkHeaders)).toEqual(sessionWithoutKey);
});

it("returns a retry interval when the inbox has used its sign-in allowance", async () => {
  const email = `${randomUUID()}@example.com`;
  await db.insert(users).values({ name: "Retry researcher", email, emailVerified: true });

  for (let attempt = 1; attempt <= 6; attempt++) {
    const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
    const response = await auth.handler(
      new Request(`http://localhost:3020${sharedAuthOptions.basePath}/sign-in/email-otp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, otp }),
      }),
    );

    if (attempt <= 5) {
      expect(response.status).toBe(200);
      continue;
    }

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ message: "Too many sign-in attempts" });
    const retryAfter = Number(response.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(900);
  }
});
