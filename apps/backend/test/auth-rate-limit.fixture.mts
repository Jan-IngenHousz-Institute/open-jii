import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { StatusCodes } from "http-status-codes";
import { Logger, LoggerModule } from "nestjs-pino";
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { PassThrough } from "node:stream";
import { mock } from "node:test";
import request from "supertest";
import { runnerImport } from "vite";
import { z } from "zod";

import { AUTH_CLIENT_NETWORK_KEY_HEADER, sharedAuthOptions } from "@repo/auth/options";
import { db, eq, rateLimits, sessions, signInEmailRateLimits, users } from "@repo/database";

import type * as BackendLogger from "../src/common/config/backend-logger";
import type * as CorsConfig from "../src/common/config/cors.config";
import type * as AuthRegistration from "../src/common/modules/auth/auth.module";

strictEqual(process.env.NODE_ENV, "production");
strictEqual(process.env.TEST, undefined);

const logStream = new PassThrough();
let logOutput = "";
logStream.setEncoding("utf8").on("data", (chunk: string) => {
  logOutput += chunk;
});
const { module } = await runnerImport<typeof AuthRegistration>(
  resolve(import.meta.dirname, "../src/common/modules/auth/auth.module.ts"),
);
const {
  module: { backendPinoHttpOptions },
} = await runnerImport<typeof BackendLogger>(
  resolve(import.meta.dirname, "../src/common/config/backend-logger.ts"),
);
class FixtureModule {}
const app = await NestFactory.create<INestApplication<Server>>(
  {
    module: FixtureModule,
    imports: [
      LoggerModule.forRoot({ pinoHttp: [backendPinoHttpOptions, logStream] }),
      module.backendAuthModule,
    ],
  },
  { bufferLogs: true, abortOnError: false },
);
app.useLogger(app.get(Logger));
const {
  module: { default: corsConfig },
} = await runnerImport<typeof CorsConfig>(
  resolve(import.meta.dirname, "../src/common/config/cors.config.ts"),
);
const origin = "http://localhost:3000";
app.enableCors({ ...corsConfig().options, origin: [origin] });

const forwardedWarning = "Auth request has no resolvable forwarded viewer";
const warningLine = z.strictObject({
  level: z.literal(40),
  time: z.number(),
  pid: z.literal(process.pid),
  hostname: z.literal(hostname()),
  name: z.literal("backend"),
  context: z.literal("AuthClientNetwork"),
  msg: z.literal(forwardedWarning),
  forwardedEntries: z.number(),
  peerIsPrivate: z.literal(false),
});

function forwardedWarningLines() {
  return logOutput.split("\n").filter((line) => line.includes(forwardedWarning));
}

function assertForwardedWarning(forwardedEntries: number) {
  const lines = forwardedWarningLines();
  strictEqual(lines.length, 1);
  const warning = warningLine.parse(JSON.parse(lines[0]));
  strictEqual(warning.forwardedEntries, forwardedEntries);
}

const sendCodePath = "/email-otp/send-verification-otp";
const signInPath = "/sign-in/email-otp";
const getSessionPath = `${sharedAuthOptions.basePath}/get-session`;
const sessionResponse = z.object({
  session: z.object({ ipAddress: z.string().nullable() }),
  user: z.object({ id: z.string() }),
});
const viewerA = "2001:db8::a";
const viewerAOnSameNetwork = "2001:0DB8:0000:0000:fe00::2";
const viewerB = "2001:db8:0:1::b";
const edge = "203.0.113.1";
const viewerAChain = `${viewerA}, ${edge}`;
const viewerANetworkKey = "fdf7:7af3:2619:efb0:fc9f:0120:027c:791b";

async function exerciseBudgets(
  http: ReturnType<typeof request>,
  ipv6Http: ReturnType<typeof request>,
) {
  let sequence = 0;

  function sendCodeFrom(client: ReturnType<typeof request>) {
    return (
      forwardedFor?: string,
      internalAddress?: string,
      email = `auth-rate-limit-spec-${++sequence}@example.com`,
    ) => {
      const req = client.post(`${sharedAuthOptions.basePath}${sendCodePath}`);
      req.set("Origin", origin);
      if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
      if (internalAddress) req.set(AUTH_CLIENT_NETWORK_KEY_HEADER, internalAddress);
      return req.send({ email, type: "sign-in" });
    };
  }

  const sendCode = sendCodeFrom(http);
  const sendCodeFromIpv6 = sendCodeFrom(ipv6Http);
  const otherAddress = "192.0.2.77";
  const viewerBChain = `${viewerB}, ${edge}`;
  const sameNetworkChain = `${viewerAOnSameNetwork}, ${edge}`;

  const viewerAEmail = "auth-rate-limit-viewer-a@example.com";
  await sendCode(viewerAChain, undefined, viewerAEmail).expect(StatusCodes.OK);
  await sendCode(viewerAChain).expect(StatusCodes.OK);
  await sendCode(sameNetworkChain).expect(StatusCodes.OK);
  const limited = await sendCode(sameNetworkChain).expect(StatusCodes.TOO_MANY_REQUESTS);
  strictEqual(limited.headers["access-control-allow-origin"], origin);
  ok(limited.headers["access-control-expose-headers"].split(",").includes("Retry-After"));
  ok(/^\d+$/.test(limited.headers["retry-after"]));
  await sendCode(`${otherAddress}, ${viewerAChain}`).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(viewerAChain, otherAddress).expect(StatusCodes.TOO_MANY_REQUESTS);

  for (let attempt = 0; attempt < 3; attempt++) {
    await sendCode(`${viewerA}, ${viewerBChain}`, viewerA).expect(StatusCodes.OK);
  }
  await sendCode(viewerBChain).expect(StatusCodes.TOO_MANY_REQUESTS);

  await sendCode(`192.0.2.10, ${edge}`).expect(StatusCodes.OK);
  await sendCode(`::ffff:192.0.2.10, ${edge}`).expect(StatusCodes.OK);
  deepStrictEqual(forwardedWarningLines(), []);

  await sendCode().expect(StatusCodes.OK);
  assertForwardedWarning(0);
  await sendCode(otherAddress).expect(StatusCodes.OK);
  await sendCode(`invalid, ${edge}`).expect(StatusCodes.OK);
  await sendCode(undefined, otherAddress).expect(StatusCodes.TOO_MANY_REQUESTS);

  await sendCodeFromIpv6().expect(StatusCodes.OK);
  await sendCodeFromIpv6(otherAddress).expect(StatusCodes.OK);
  await sendCodeFromIpv6(`invalid, ${edge}`).expect(StatusCodes.OK);
  await sendCodeFromIpv6().expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(viewerAChain).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(`192.0.2.10, ${edge}`).expect(StatusCodes.OK);

  const [viewer] = await db
    .insert(users)
    .values({ name: "Rate limit fixture", email: viewerAEmail, emailVerified: true })
    .returning({ id: users.id });
  const { auth } = await import("@repo/auth/server");
  const { otp } = await auth.api.getVerificationOTP({
    query: { email: viewerAEmail, type: "sign-in" },
  });
  ok(otp);
  const signIn = await http
    .post(`${sharedAuthOptions.basePath}${signInPath}`)
    .set("X-Forwarded-For", viewerAChain)
    .send({ email: viewerAEmail, otp })
    .expect(StatusCodes.OK);

  const cookie = signIn
    .get("Set-Cookie")
    ?.map((value) => value.split(";", 1)[0])
    .join("; ");
  ok(cookie);
  const cookieSession = await http
    .get(getSessionPath)
    .set("Cookie", cookie)
    .set("X-Forwarded-For", viewerAChain)
    .expect(StatusCodes.OK);
  deepStrictEqual(sessionResponse.parse(cookieSession.body), {
    session: { ipAddress: "" },
    user: { id: viewer.id },
  });
  strictEqual(cookieSession.text.includes(viewerANetworkKey), false);

  const { key } = await auth.api.createApiKey({ body: { name: "Fixture key", userId: viewer.id } });
  const apiKeySession = await http
    .get(getSessionPath)
    .set("X-Api-Key", key)
    .set("X-Forwarded-For", viewerAChain)
    .set(AUTH_CLIENT_NETWORK_KEY_HEADER, "192.0.2.77")
    .expect(StatusCodes.OK);
  deepStrictEqual(sessionResponse.parse(apiKeySession.body), {
    session: { ipAddress: null },
    user: { id: viewer.id },
  });
  strictEqual(apiKeySession.text.includes(viewerANetworkKey), false);
}

async function exerciseEmailBudgets(http: ReturnType<typeof request>) {
  const inbox = "sign-in-budget@example.com";
  const other = "separate-inbox@example.com";
  const postFrom = (address: number, path: string, body: object) =>
    http
      .post(`${sharedAuthOptions.basePath}${path}`)
      .set("Origin", origin)
      .set("X-Forwarded-For", `192.0.2.${address}, ${edge}`)
      .send(body);
  const send = (address: number, email: string) =>
    postFrom(address, sendCodePath, { email, type: "sign-in" });
  const verify = (address: number, email: string, otp: string) =>
    postFrom(address, signInPath, { email, otp });

  for (const address of [10, 11, 12, 13, 14]) await send(address, inbox).expect(StatusCodes.OK);
  await send(15, inbox.toUpperCase())
    .expect(StatusCodes.TOO_MANY_REQUESTS)
    .expect("Retry-After", /^\d+$/);
  await send(15, other).expect(StatusCodes.OK);

  await db.insert(users).values({ name: "Rate limit fixture", email: inbox, emailVerified: true });
  for (const [index, type] of ["email-verification", "forget-password"].entries()) {
    await postFrom(30 + index, sendCodePath, { email: inbox, type })
      .expect(StatusCodes.TOO_MANY_REQUESTS)
      .expect("Retry-After", /^\d+$/);
  }
  for (const path of ["/email-otp/request-password-reset", "/forget-password/email-otp"]) {
    await postFrom(33, path, { email: inbox })
      .expect(StatusCodes.TOO_MANY_REQUESTS)
      .expect("Retry-After", /^\d+$/);
  }
  const { auth } = await import("@repo/auth/server");
  const { otp } = await auth.api.getVerificationOTP({ query: { email: inbox, type: "sign-in" } });
  ok(otp);
  await verify(16, inbox, otp).expect(StatusCodes.OK);

  for (const address of [20, 21, 22, 23]) {
    await verify(address, inbox, "000000").expect(StatusCodes.BAD_REQUEST);
  }
  await verify(24, inbox.toUpperCase(), "000000")
    .expect(StatusCodes.TOO_MANY_REQUESTS)
    .expect("Retry-After", /^\d+$/);
  const { otp: otherOtp } = await auth.api.getVerificationOTP({
    query: { email: other, type: "sign-in" },
  });
  ok(otherOtp);
  await db.insert(users).values({ name: "Other fixture", email: other, emailVerified: true });
  await verify(24, other, otherOtp).expect(StatusCodes.OK);

  const rows = await db.select({ key: signInEmailRateLimits.key }).from(signInEmailRateLimits);
  strictEqual(rows.length, 4);
  ok(rows.every(({ key }) => /^[0-9a-f]{64}$/.test(key)));

  const staleNetworkKey = `fd00::feed|${sendCodePath}`;
  const startedAt = Date.now();
  await db.insert(rateLimits).values({ key: staleNetworkKey, count: 1, lastRequest: startedAt });
  let now = startedAt + 61_000;
  const clock = mock.method(Date, "now", () => now);
  try {
    // Reusing an expired network bucket makes Better Auth prune old network rows.
    const limited = await send(10, inbox)
      .expect(StatusCodes.TOO_MANY_REQUESTS)
      .expect("Retry-After", /^8\d{2}$/);
    strictEqual(limited.headers["access-control-allow-origin"], origin);
    ok(limited.headers["access-control-expose-headers"].split(",").includes("Retry-After"));
    deepStrictEqual(
      await db.select().from(rateLimits).where(eq(rateLimits.key, staleNetworkKey)),
      [],
    );
    await verify(25, inbox, "000000")
      .expect(StatusCodes.TOO_MANY_REQUESTS)
      .expect("Retry-After", /^8\d{2}$/);

    now = startedAt + 15 * 60_000;
    await send(10, inbox).expect(StatusCodes.OK);
    await verify(25, inbox, "000000").expect(StatusCodes.BAD_REQUEST);
    const newRows = await db.select().from(signInEmailRateLimits);
    strictEqual(newRows.length, 2);
    ok(newRows.every((row) => row.startedAt === now && row.count === 1));
  } finally {
    clock.mock.restore();
  }
}

try {
  await app.listen(0, "127.0.0.1");
  const http = request(await app.getUrl());
  const emailBudgets = process.argv[2] === "email-budgets";
  const restart = process.argv[2] === "reuse-budgets";
  if (emailBudgets) {
    await exerciseEmailBudgets(http);
  } else if (restart) {
    await http
      .post(`${sharedAuthOptions.basePath}${sendCodePath}`)
      .set("X-Forwarded-For", viewerAChain)
      .send({ email: "auth-rate-limit-restart@example.com", type: "sign-in" })
      .expect(StatusCodes.TOO_MANY_REQUESTS);
    await http
      .post(`${sharedAuthOptions.basePath}${sendCodePath}`)
      .set("X-Forwarded-For", "192.0.2.77")
      .send({ email: "auth-rate-limit-restart-peer@example.com", type: "sign-in" })
      .expect(StatusCodes.TOO_MANY_REQUESTS);
  } else {
    const primaryServer = app.getHttpServer();
    // Both loopback listeners serve the same Nest app with their real socket peers.
    await using ipv6Server = createServer((req, res) => {
      primaryServer.emit("request", req, res);
    });
    ipv6Server.listen(0, "::1");
    await once(ipv6Server, "listening");
    const address = ipv6Server.address();
    ok(address && typeof address !== "string");
    await exerciseBudgets(http, request(`http://[::1]:${address.port}`));
  }

  if (!emailBudgets) {
    assertForwardedWarning(restart ? 1 : 0);

    deepStrictEqual(await db.select({ ipAddress: sessions.ipAddress }).from(sessions), [
      { ipAddress: "" },
    ]);

    const rows = await db
      .select({ key: rateLimits.key, count: rateLimits.count })
      .from(rateLimits)
      .orderBy(rateLimits.key);
    deepStrictEqual(rows, [
      { key: `fd6b:fea8:203a:609b:ca78:7e60:a7ee:16f7|${sendCodePath}`, count: 3 },
      { key: `fdcd:c9b6:c82f:18f4:e5d6:eaee:2848:386a|${sendCodePath}`, count: 3 },
      { key: `fdd2:85fd:3c34:22b0:628b:515a:50cb:5cce|${sendCodePath}`, count: 3 },
      { key: `fdf6:3b58:6ddf:942e:ebbc:eb70:1b2a:9223|${sendCodePath}`, count: 3 },
      { key: `${viewerANetworkKey}|${sendCodePath}`, count: 3 },
      { key: `${viewerANetworkKey}|${signInPath}`, count: 1 },
    ]);
  }
} finally {
  await app.close();
  logStream.end();
  await db.$client.end();
}
