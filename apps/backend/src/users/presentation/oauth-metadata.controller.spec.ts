import { z } from "zod";

import { mcpIssuer } from "@repo/auth/mcp";

import { TestHarness } from "../../test/test-harness";

const testApp = TestHarness.App;

beforeAll(async () => {
  await testApp.setup();
});

afterAll(async () => {
  await testApp.teardown();
});

describe("OAuth metadata", () => {
  it.each(["oauth-authorization-server", "openid-configuration"])(
    "publishes canonical %s discovery",
    async (document) => {
      const path = `/.well-known/${document}/api/v1/auth`;
      const expected = await testApp
        .get(path)
        .withoutAuth()
        .expect(200)
        .expect("Cache-Control", /^public, max-age=/);
      const metadata = z.object({ issuer: z.string() }).passthrough().parse(expected.body);
      expect(metadata.issuer).toBe(mcpIssuer);
      expect(metadata).not.toHaveProperty("registration_endpoint");

      const alternate = await testApp
        .get(`${path}?issuer=https://unexpected.example`)
        .withoutAuth()
        .set("Host", "bad host")
        .expect(200)
        .expect("Cache-Control", /^public, max-age=/);
      expect(alternate.text).toBe(expected.text);
    },
  );
});
