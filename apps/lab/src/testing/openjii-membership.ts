import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";

import type { Database } from "../db/client.server.ts";
import * as s from "../db/schema.ts";
import { JII_ORGANIZATION_ID } from "../modules/identity/core/models/jii-organization.ts";

export const openjiiCookieName = "better-auth.membership.session_token";
interface Answer {
  subject: string;
  // null answers openJII's documented 403 non-member reply.
  role: "member" | "admin" | "owner" | null;
}

/** A loopback openJII session and organization-role API keyed by session token.
 * Production-mode servers need HTTPS and the production cookie name; pass a
 * throwaway certificate the server under test trusts. */
export async function startOpenjiiMembership(
  options: { cookieName?: string; tls?: { key: string; cert: string } } = {},
) {
  const cookieName = options.cookieName ?? openjiiCookieName;
  const sessions = new Map<string, Answer>();
  const state = { unavailable: false, roleChecks: 0, sessionChecks: 0 };
  const handler = (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader("Content-Type", "application/json");
    if (state.unavailable) {
      response.statusCode = 503;
      response.end("{}");
      return;
    }
    const token = (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    const answer = token ? sessions.get(token) : undefined;
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/get-session") {
      state.sessionChecks++;
      if (!answer) {
        response.end("null");
        return;
      }
      response.end(
        JSON.stringify({
          session: {
            userId: answer.subject,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
          },
          user: {
            id: answer.subject,
            email: `${answer.subject}@example.invalid`,
            name: "openJII fixture",
            emailVerified: true,
            image: null,
            registered: true,
          },
        }),
      );
      return;
    }
    if (url.pathname === "/organization/get-active-member-role") {
      state.roleChecks++;
      if (answer?.role && url.searchParams.get("organizationId") === JII_ORGANIZATION_ID) {
        response.end(JSON.stringify({ role: answer.role }));
        return;
      }
      response.statusCode = 403;
      response.end(JSON.stringify({ code: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION" }));
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  };
  const server: Server = options.tls
    ? createTlsServer(options.tls, handler)
    : createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No openJII fixture address");
  const authUrl = `${options.tls ? "https" : "http"}://127.0.0.1:${address.port}`;
  return {
    state,
    environment: {
      OPENJII_AUTH_URL: authUrl,
      OPENJII_ADMIN_ORG_ID: JII_ORGANIZATION_ID,
      OPENJII_SESSION_COOKIE: cookieName,
      OPENJII_LOGIN_URL: `${authUrl}/login`,
    },
    /** Issue an upstream session; the returned cookie pair belongs in the request. */
    session(subject: string, role: Answer["role"] = "member") {
      const token = randomUUID();
      sessions.set(token, { subject, role });
      return {
        name: cookieName,
        token,
        cookie: `${cookieName}=${token}`,
        setRole: (next: Answer["role"]) => sessions.set(token, { subject, role: next }),
        end: () => sessions.delete(token),
      };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Connect an openJII identity to an existing GitHub account.
 * Sessions must then name the account they were signed in with. */
export async function connectOpenjii(
  db: Database,
  userId: string,
  githubAccountId: string,
  subject = `openjii-${userId}`,
) {
  const openjiiAccountId = randomUUID();
  await db.insert(s.account).values({
    id: openjiiAccountId,
    userId,
    providerId: "openjii",
    accountId: subject,
  });
  await db.insert(s.accountConnections).values({ userId, githubAccountId, openjiiAccountId });
  return { subject, openjiiAccountId };
}
