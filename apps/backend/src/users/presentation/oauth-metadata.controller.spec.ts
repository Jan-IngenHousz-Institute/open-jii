import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types";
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
      const metadata = z
        .object({ issuer: z.string(), scopes_supported: z.array(z.string()) })
        .passthrough()
        .parse(expected.body);
      expect(metadata.issuer).toBe(mcpIssuer);
      expect(metadata.scopes_supported).toContain("offline_access");
      expect(metadata).not.toHaveProperty("registration_endpoint");
      expect(metadata.id_token_signing_alg_values_supported).toEqual(["RS256"]);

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

describe.each(["http://localhost:3020", "http://localhost:3020/"])(
  "OAuth metadata for the API origin %s",
  (apiUrl) => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_API_URL", apiUrl);
      const { OAuthMetadataController } = await import("./oauth-metadata.controller");
      const moduleRef = await Test.createTestingModule({
        controllers: [OAuthMetadataController],
      }).compile();
      app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
      await app.init();
    });

    afterAll(async () => {
      await app.close();
      vi.unstubAllEnvs();
    });

    it.each(["oauth-authorization-server", "openid-configuration"])(
      "publishes %s at the root address with a single-slash issuer",
      async (document) => {
        const response = await request(app.getHttpServer())
          .get(`/.well-known/${document}/api/v1/auth`)
          .expect(200);
        const metadata = z.object({ issuer: z.string() }).passthrough().parse(response.body);
        expect(metadata.issuer).toBe("http://localhost:3020/api/v1/auth");
      },
    );
  },
);
