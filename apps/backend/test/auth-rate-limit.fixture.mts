import { NestFactory } from "@nestjs/core";
import { StatusCodes } from "http-status-codes";
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { resolve } from "node:path";
import request from "supertest";
import { runnerImport } from "vite";

import { AUTH_CLIENT_KEY_HEADER, sharedAuthOptions } from "@repo/auth/options";
import { db, rateLimits, sessions, users } from "@repo/database";

import type * as AuthRegistration from "../src/common/modules/auth/auth.module";

strictEqual(process.env.NODE_ENV, "production");
strictEqual(process.env.TEST, undefined);

const { module } = await runnerImport<typeof AuthRegistration>(
  resolve(import.meta.dirname, "../src/common/modules/auth/auth.module.ts"),
);
const app = await NestFactory.create(module.backendAuthModule, {
  logger: false,
  abortOnError: false,
});
const sendCodePath = "/email-otp/send-verification-otp";
const signInPath = "/sign-in/email-otp";
const viewerA = "2001:db8::a";
const viewerAOnSameNetwork = "2001:0DB8:0000:0000:fe00::2";
const viewerB = "2001:db8:0:1::b";
const edge = "203.0.113.1";
const viewerAChain = `${viewerA}, ${edge}`;

async function exerciseBudgets(http: ReturnType<typeof request>) {
  let sequence = 0;

  function sendCode(
    forwardedFor?: string,
    internalAddress?: string,
    email = `auth-rate-limit-spec-${++sequence}@example.com`,
  ) {
    const req = http.post(`${sharedAuthOptions.basePath}${sendCodePath}`);
    if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
    if (internalAddress) req.set(AUTH_CLIENT_KEY_HEADER, internalAddress);
    return req.send({ email, type: "sign-in" });
  }

  const otherAddress = "192.0.2.77";
  const viewerBChain = `${viewerB}, ${edge}`;
  const sameNetworkChain = `${viewerAOnSameNetwork}, ${edge}`;

  const viewerAEmail = "auth-rate-limit-viewer-a@example.com";
  await sendCode(viewerAChain, undefined, viewerAEmail).expect(StatusCodes.OK);
  await sendCode(viewerAChain).expect(StatusCodes.OK);
  await sendCode(sameNetworkChain).expect(StatusCodes.OK);
  await sendCode(sameNetworkChain).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(`${otherAddress}, ${viewerAChain}`).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(viewerAChain, otherAddress).expect(StatusCodes.TOO_MANY_REQUESTS);

  for (let attempt = 0; attempt < 3; attempt++) {
    await sendCode(`${viewerA}, ${viewerBChain}`, viewerA).expect(StatusCodes.OK);
  }
  await sendCode(viewerBChain).expect(StatusCodes.TOO_MANY_REQUESTS);

  await sendCode(`192.0.2.10, ${edge}`).expect(StatusCodes.OK);
  await sendCode(`::ffff:192.0.2.10, ${edge}`).expect(StatusCodes.OK);

  await sendCode().expect(StatusCodes.OK);
  await sendCode(otherAddress).expect(StatusCodes.OK);
  await sendCode(`invalid, ${edge}`).expect(StatusCodes.OK);
  await sendCode(undefined, otherAddress).expect(StatusCodes.TOO_MANY_REQUESTS);

  await db
    .insert(users)
    .values({ name: "Rate limit fixture", email: viewerAEmail, emailVerified: true });
  const { auth } = await import("@repo/auth/server");
  const { otp } = await auth.api.getVerificationOTP({
    query: { email: viewerAEmail, type: "sign-in" },
  });
  ok(otp);
  await http
    .post(`${sharedAuthOptions.basePath}${signInPath}`)
    .set("X-Forwarded-For", viewerAChain)
    .send({ email: viewerAEmail, otp })
    .expect(StatusCodes.OK);
}

try {
  await app.listen(0, "127.0.0.1");
  const http = request(await app.getUrl());
  if (process.argv[2] === "reuse-budgets") {
    await http
      .post(`${sharedAuthOptions.basePath}${sendCodePath}`)
      .set("X-Forwarded-For", viewerAChain)
      .send({ email: "auth-rate-limit-restart@example.com", type: "sign-in" })
      .expect(StatusCodes.TOO_MANY_REQUESTS);
  } else {
    await exerciseBudgets(http);
  }

  deepStrictEqual(await db.select({ ipAddress: sessions.ipAddress }).from(sessions), [
    { ipAddress: "" },
  ]);

  const rows = await db
    .select({ key: rateLimits.key, count: rateLimits.count })
    .from(rateLimits)
    .orderBy(rateLimits.key);
  deepStrictEqual(rows, [
    { key: `fdcd:c9b6:c82f:18f4:e5d6:eaee:2848:386a|${sendCodePath}`, count: 3 },
    { key: `fdd2:85fd:3c34:22b0:628b:515a:50cb:5cce|${sendCodePath}`, count: 2 },
    { key: `fdf7:7af3:2619:efb0:fc9f:0120:027c:791b|${sendCodePath}`, count: 3 },
    { key: `fdf7:7af3:2619:efb0:fc9f:0120:027c:791b|${signInPath}`, count: 1 },
    { key: `no-trusted-ip|${sendCodePath}`, count: 3 },
  ]);
} finally {
  await app.close();
  await db.$client.end();
}
