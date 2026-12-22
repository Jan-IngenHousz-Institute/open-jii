import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types";
import { z } from "zod";

import { localAppMetadata, mcpIssuer } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";

import { TestHarness } from "../../test/test-harness";

const testApp = TestHarness.App;
const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
const discoveryDocument = z.record(z.string(), z.unknown());
const keyBoundTokenField = "dpop_signing_alg_values_supported";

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

describe("Local app metadata", () => {
  it("is served at the address it names", async () => {
    const { pathname } = new URL(localAppMetadata.client_id);
    const response = await testApp
      .get(pathname)
      .withoutAuth()
      .expect(200)
      .expect("Content-Type", /^application\/json/);
    expect(response.body).toEqual(localAppMetadata);
  });
});

describe("OAuth discovery documents", () => {
  it("offers no tokens bound to a client's key at any discovery address", async () => {
    const issuerRequest = () => new Request(mcpIssuer);
    const authorizationServer = discoveryDocument.parse(
      await auth.api.getOAuthServerConfig({ request: issuerRequest(), asResponse: false }),
    );
    const openIdConfiguration = discoveryDocument.parse(
      await auth.api.getOpenIdConfig({ request: issuerRequest(), asResponse: false }),
    );
    expect(authorizationServer).toHaveProperty(keyBoundTokenField);
    expect(openIdConfiguration).toHaveProperty(keyBoundTokenField);

    const fromBackend = async (path: string) =>
      discoveryDocument.parse((await testApp.get(path).withoutAuth().expect(200)).body);
    const fromProvider = async (path: string) => {
      const response = await auth.handler(new Request(new URL(path, auth.options.baseURL)));
      expect(response.status, path).toBe(200);
      return discoveryDocument.parse(await response.json());
    };
    const served: [string, Record<string, unknown>, Record<string, unknown>][] = [
      [
        "/.well-known/oauth-authorization-server/api/v1/auth",
        await fromBackend("/.well-known/oauth-authorization-server/api/v1/auth"),
        authorizationServer,
      ],
      [
        "/.well-known/openid-configuration/api/v1/auth",
        await fromBackend("/.well-known/openid-configuration/api/v1/auth"),
        openIdConfiguration,
      ],
      [
        "/api/v1/auth/.well-known/oauth-authorization-server",
        await fromProvider("/api/v1/auth/.well-known/oauth-authorization-server"),
        openIdConfiguration,
      ],
      [
        "/api/v1/auth/.well-known/openid-configuration",
        await fromProvider("/api/v1/auth/.well-known/openid-configuration"),
        openIdConfiguration,
      ],
    ];

    for (const [path, document, providerDocument] of served) {
      expect(document, path).not.toHaveProperty(keyBoundTokenField);
      const expected = { ...providerDocument };
      delete expected[keyBoundTokenField];
      if ("prompt_values_supported" in expected) {
        expected.claims_parameter_supported = false;
        expected.prompt_values_supported = ["login", "consent", "none"];
      }
      expect(document, path).toEqual(expected);
      expect(document.issuer, path).toBe(mcpIssuer);
      expect(document.id_token_signing_alg_values_supported, path).toEqual(["RS256"]);
      expect(document.grant_types_supported, path).toEqual(
        expect.arrayContaining(["authorization_code", "refresh_token"]),
      );
      expect(document.code_challenge_methods_supported, path).toEqual(["S256"]);
      expect(document, path).not.toHaveProperty("registration_endpoint");
    }
  });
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
