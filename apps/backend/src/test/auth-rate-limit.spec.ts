import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { StatusCodes } from "http-status-codes";
import type request from "supertest";
import type { App } from "supertest/types";

import { AUTH_CLIENT_ADDRESS_HEADER, sharedAuthOptions } from "@repo/auth/options";
import type * as AuthServer from "@repo/auth/server";
import { db, like, rateLimits, verifications } from "@repo/database";

import { setAuthClientAddress } from "../common/middleware/auth-client-address.middleware";
import { requestsTo } from "./local-requests";

const sendCodePath = "/email-otp/send-verification-otp";
const emailPrefix = "auth-rate-limit-spec-";
const sendCodeRateLimits = like(rateLimits.key, `%|${sendCodePath}`);

describe("Auth client address rate limits", () => {
  let app: INestApplication<App> | undefined;
  let http: ReturnType<typeof request>;
  let sequence = 0;

  async function clearRequests() {
    await db.delete(rateLimits).where(sendCodeRateLimits);
    await db.delete(verifications).where(like(verifications.identifier, `%${emailPrefix}%`));
  }

  function sendCode(forwardedFor?: string, internalAddress?: string) {
    const req = http.post(`${sharedAuthOptions.basePath}${sendCodePath}`);
    if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
    if (internalAddress) req.set(AUTH_CLIENT_ADDRESS_HEADER, internalAddress);
    return req.send({ email: `${emailPrefix}${++sequence}@example.com`, type: "sign-in" });
  }

  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_EMAIL_SERVER", undefined);
    const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
    const module = await Test.createTestingModule({
      imports: [AuthModule.forRoot({ auth, middleware: setAuthClientAddress })],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>({ logger: false });
    http = await requestsTo(app);
  });

  beforeEach(clearRequests);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    await clearRequests();
  });

  it("counts each viewer separately and ignores caller-provided addresses", async () => {
    const viewerA = "2001:db8::a";
    const viewerB = "2001:db8::b";
    const edge = "203.0.113.1";
    const viewerAChain = `${viewerA}, ${edge}`;
    const viewerBChain = `${viewerB}, ${edge}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      await sendCode(viewerAChain).expect(StatusCodes.OK);
    }
    await sendCode(viewerAChain).expect(StatusCodes.TOO_MANY_REQUESTS);

    await sendCode(`${viewerB}, ${viewerAChain}`).expect(StatusCodes.TOO_MANY_REQUESTS);
    await sendCode(viewerAChain, viewerB).expect(StatusCodes.TOO_MANY_REQUESTS);

    for (let attempt = 0; attempt < 3; attempt++) {
      await sendCode(viewerBChain, viewerA).expect(StatusCodes.OK);
    }
    await sendCode(viewerBChain).expect(StatusCodes.TOO_MANY_REQUESTS);
    expect(
      await db.select({ count: rateLimits.count }).from(rateLimits).where(sendCodeRateLimits),
    ).toEqual([{ count: 3 }, { count: 3 }]);
  });

  it("shares one budget when the forwarded chain has no verified viewer", async () => {
    await sendCode().expect(StatusCodes.OK);
    await sendCode("192.0.2.1").expect(StatusCodes.OK);
    await sendCode("unknown, 203.0.113.1").expect(StatusCodes.OK);
    await sendCode(undefined, "192.0.2.2").expect(StatusCodes.TOO_MANY_REQUESTS);
    expect(
      await db.select({ count: rateLimits.count }).from(rateLimits).where(sendCodeRateLimits),
    ).toEqual([{ count: 3 }]);
  });
});
