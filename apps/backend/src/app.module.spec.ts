import { MODULE_METADATA } from "@nestjs/common/constants";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";

import { AppModule } from "./app.module";
import { backendAuthModule } from "./common/modules/auth/auth.module";
import { TestHarness } from "./test/test-harness";

it("imports the auth registration in AppModule", () => {
  expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule)).toContain(backendAuthModule);
});

describe("AppModule", () => {
  const testApp = TestHarness.App;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // A session read spends a unit of an API key's rate limit, so a second one halves the limit.
  it("reads the session once for a request", async () => {
    const reads = testApp.sessionLookup.mock.calls.length;

    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withAuth(userId)
      .query({ query: "wheat" })
      .expect(StatusCodes.OK);

    expect(testApp.sessionLookup.mock.calls.length - reads).toBe(1);
  });

  it("still refuses a request with no session", async () => {
    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withoutAuth()
      .query({ query: "wheat" })
      .expect(StatusCodes.UNAUTHORIZED);
  });
});
