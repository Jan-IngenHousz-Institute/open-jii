import { NestFactory } from "@nestjs/core";
import { StatusCodes } from "http-status-codes";
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { resolve } from "node:path";
import request from "supertest";
import { runnerImport } from "vite";

import { AUTH_CLIENT_ADDRESS_HEADER, sharedAuthOptions } from "@repo/auth/options";
import { db, rateLimits, sessions, users } from "@repo/database";

import type * as AuthRegistration from "../common/modules/auth/auth.module";

strictEqual(process.env.NODE_ENV, "production");
strictEqual(process.env.TEST, undefined);

const { module } = await runnerImport<typeof AuthRegistration>(
  resolve(import.meta.dirname, "../common/modules/auth/auth.module.ts"),
);
const app = await NestFactory.create(module.backendAuthModule, {
  logger: false,
  abortOnError: false,
});
const sendCodePath = "/email-otp/send-verification-otp";
const signInPath = "/sign-in/email-otp";

try {
  await app.listen(0, "127.0.0.1");
  const http = request(await app.getUrl());
  let sequence = 0;

  function sendCode(
    forwardedFor?: string,
    internalAddress?: string,
    email = `auth-rate-limit-spec-${++sequence}@example.com`,
  ) {
    const req = http.post(`${sharedAuthOptions.basePath}${sendCodePath}`);
    if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
    if (internalAddress) req.set(AUTH_CLIENT_ADDRESS_HEADER, internalAddress);
    return req.send({ email, type: "sign-in" });
  }

  const viewerA = "2001:db8::a";
  const viewerB = "2001:db8::b";
  const edge = "203.0.113.1";
  const otherAddress = "192.0.2.77";
  const viewerAChain = `${viewerA}, ${edge}`;
  const viewerBChain = `${viewerB}, ${edge}`;

  const viewerAEmail = "auth-rate-limit-viewer-a@example.com";
  await sendCode(viewerAChain, undefined, viewerAEmail).expect(StatusCodes.OK);
  for (let attempt = 1; attempt < 3; attempt++) {
    await sendCode(viewerAChain).expect(StatusCodes.OK);
  }
  await sendCode(viewerAChain).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(`${otherAddress}, ${viewerAChain}`).expect(StatusCodes.TOO_MANY_REQUESTS);
  await sendCode(viewerAChain, otherAddress).expect(StatusCodes.TOO_MANY_REQUESTS);

  for (let attempt = 0; attempt < 3; attempt++) {
    await sendCode(`${viewerA}, ${viewerBChain}`, viewerA).expect(StatusCodes.OK);
  }
  await sendCode(viewerBChain).expect(StatusCodes.TOO_MANY_REQUESTS);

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
  deepStrictEqual(await db.select({ ipAddress: sessions.ipAddress }).from(sessions), [
    { ipAddress: "" },
  ]);

  const rows = await db
    .select({ key: rateLimits.key, count: rateLimits.count })
    .from(rateLimits)
    .orderBy(rateLimits.key);
  deepStrictEqual(rows, [
    { key: `2001:0db8:0000:0000:0000:0000:0000:000a|${sendCodePath}`, count: 3 },
    { key: `2001:0db8:0000:0000:0000:0000:0000:000a|${signInPath}`, count: 1 },
    { key: `2001:0db8:0000:0000:0000:0000:0000:000b|${sendCodePath}`, count: 3 },
    { key: `no-trusted-ip|${sendCodePath}`, count: 3 },
  ]);
} finally {
  await app.close();
  await db.$client.end();
}
