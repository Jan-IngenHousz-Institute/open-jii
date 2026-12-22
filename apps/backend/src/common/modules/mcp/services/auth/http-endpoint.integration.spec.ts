import {
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
} from "@modelcontextprotocol/client";
import { generateKeyPairSync, sign } from "node:crypto";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";

import { mcpIssuer, mcpResource, mcpScopesSupported } from "@repo/auth/mcp";
import { eq, jwks } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-routes";

const suite = useMcpHarness();
const { app, tokenFor } = suite;

const resourceMetadataPath = `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`;
function listTools(path = MCP_PATH) {
  return app
    .post(path)
    .set("Accept", "application/json, text/event-stream")
    .set("MCP-Protocol-Version", "2025-11-25")
    .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
}

function expectRs256(token: string) {
  const [header] = token.split(".");
  expect(JSON.parse(Buffer.from(header, "base64url").toString("utf8"))).toMatchObject({
    alg: "RS256",
  });
}

async function expectChallenge(request: ReturnType<typeof listTools>) {
  const response = await request.expect(401);
  const challenge = response.get("WWW-Authenticate");
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge).not.toMatch(/\bDPoP\b|\balgs\s*=/i);
  expect(challenge).toContain(`resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`);
  expect(challenge).toContain(`scope="${mcpScopesSupported.join(" ")}"`);
  expect(app.sessionLookup).not.toHaveBeenCalled();
  return response;
}

describe("MCP HTTP endpoint", () => {
  it("lets the MCP client discover every scope a user can allow, and the issuer, from the challenge", async () => {
    const origin = await app.application.getUrl();
    const challenge = await fetch(new URL(MCP_PATH, origin), { method: "POST", redirect: "error" });
    expect(challenge.status).toBe(401);
    const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(challenge);
    expect(resourceMetadataUrl?.href).toBe(new URL(resourceMetadataPath, mcpResource).href);
    expect(scope?.split(" ")).toEqual(mcpScopesSupported);

    const { resourceMetadata, authorizationServerMetadata } = await discoverOAuthServerInfo(
      mcpResource,
      {
        resourceMetadataUrl,
        fetchFn: (url, init) => {
          // Discovery advertises the canonical origin. Keep every request on the test listener.
          const target = new URL(url);
          expect(target.origin).toBe(new URL(mcpResource).origin);
          return fetch(`${origin}${target.pathname}${target.search}`, {
            ...init,
            redirect: "error",
          });
        },
      },
    );
    expect(resourceMetadata?.resource).toBe(mcpResource);
    expect(resourceMetadata?.scopes_supported).toEqual(mcpScopesSupported);
    expect(authorizationServerMetadata?.issuer).toBe(mcpIssuer);
    expect(authorizationServerMetadata?.scopes_supported).toEqual(
      expect.arrayContaining(mcpScopesSupported),
    );
  });

  it("publishes bearer header authentication and the configured scopes at both discovery addresses", async () => {
    for (const path of [resourceMetadataPath, MCP_RESOURCE_METADATA_PATH]) {
      const response = await app.get(path).expect(200).expect("Cache-Control", "no-store");
      expect(response.body).toMatchObject({
        resource: mcpResource,
        authorization_servers: [mcpIssuer],
        scopes_supported: mcpScopesSupported,
        bearer_methods_supported: ["header"],
      });
      expect(response.body).not.toHaveProperty("dpop_signing_alg_values_supported");
    }
  });

  it.each(["2025-11-25", "2026-07-28"])(
    "authenticates %s requests before reading the MCP body",
    async (revision) => {
      const headers = {
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": revision,
        "MCP-Method": "tools/list",
      };
      const rejected = () => app.post(MCP_PATH).set(headers).type("application/json");
      const body = `${" ".repeat(4 * 1024 * 1024 - 1)}{}`;
      const missing = await expectChallenge(rejected().send("{"));
      expect(missing.body).toEqual({ error: "invalid_token", error_description: "Invalid token" });
      expect(missing.get("WWW-Authenticate")).toBe(
        'Bearer error="invalid_token", error_description="Invalid token", ' +
          `scope="${mcpScopesSupported.join(" ")}", resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`,
      );

      const invalid = await expectChallenge(
        rejected().set("Authorization", "Bearer invalid").send("{"),
      );
      expect(invalid.text).toBe(missing.text);
      expect(invalid.get("WWW-Authenticate")).toBe(missing.get("WWW-Authenticate"));

      const noScope = await tokenFor(crypto.randomUUID(), { scope: "openid" });
      const url = new URL(MCP_PATH, await app.application.getUrl());
      // Let the server refuse the declared oversized body before any bytes arrive.
      // Uploading it races the server's Connection: close on an early refusal.
      for (const [token, status, code] of [
        [undefined, 401, "invalid_token"],
        [noScope, 403, "insufficient_scope"],
      ] as const) {
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
          const pending = request(
            url,
            {
              method: "POST",
              headers: {
                ...headers,
                ...(token && { Authorization: `Bearer ${token}` }),
                "Content-Type": "application/json",
                "Content-Length": body.length,
              },
              signal: AbortSignal.timeout(2_000),
              agent: false,
            },
            resolve,
          );
          pending.once("error", reject);
          pending.flushHeaders();
        });
        response.resume();
        expect(response.statusCode).toBe(status);
        expect(response.headers["www-authenticate"]).toContain(`error="${code}"`);
      }

      const token = await tokenFor(crypto.randomUUID());
      await rejected().set("Authorization", `Bearer ${token}`).send(body).expect(413);
    },
  );

  it.each(["2025-11-25", "2026-07-28"])(
    "refuses an unauthorized %s fetch call before the body ends",
    async (revision) => {
      const userId = await app.createTestUser();
      const { experiment } = await app.createExperiment({
        name: "Public trial",
        userId,
        visibility: "public",
      });
      const name = TOOL_REGISTRY.fetch.name;
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { id: experiment.id } },
      });
      const url = new URL(MCP_PATH, await app.application.getUrl());

      for (const [claims, status, code] of [
        [{ exp: 1 }, 401, "invalid_token"],
        [{ scope: "openid" }, 403, "insufficient_scope"],
      ] as const) {
        const token = await tokenFor(userId, claims);
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
          const pending = request(
            url,
            {
              method: "POST",
              headers: {
                Accept: "application/json, text/event-stream",
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "Transfer-Encoding": "chunked",
                "MCP-Protocol-Version": revision,
                "MCP-Method": "tools/call",
                "MCP-Name": name,
              },
              signal: AbortSignal.timeout(2_000),
              agent: false,
            },
            resolve,
          );
          pending.once("error", reject);
          // Leave the transfer open so the tool cannot receive a parsed call.
          pending.write(body);
        });
        response.resume();
        expect(response.statusCode).toBe(status);
        expect(response.headers["www-authenticate"]).toContain(`error="${code}"`);
      }
      expect(app.sessionLookup).not.toHaveBeenCalled();
    },
  );

  it("keeps the REST JSON parser and limit", async () => {
    const body = `${" ".repeat(10 * 1024 * 1024 - 2)}{}`;
    const post = () => app.post("/api/v1/experiments").withoutAuth().type("application/json");
    await post().send("{").expect(400);
    await post().send(body).expect(401);
    await post().send(`${body} `).expect(413);
  });

  it("allows a query on the exact MCP path and refuses route aliases", async () => {
    const token = await tokenFor(crypto.randomUUID());
    const authorization = `Bearer ${token}`;
    await listTools("/mcp?x=1").set("Authorization", authorization).expect(200);
    await listTools("/MCP").set("Authorization", authorization).expect(404);
    await listTools("/mcp/").set("Authorization", authorization).expect(404);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("accepts an RS256 access token for this resource", async () => {
    const token = await tokenFor(crypto.randomUUID());
    expectRs256(token);
    await listTools().set("Authorization", `Bearer ${token}`).expect(200);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it.each(["Bearer", "bearer", "BEARER"])("accepts a single %s credential", async (scheme) => {
    const token = await tokenFor(crypto.randomUUID());
    await listTools().set("Authorization", `${scheme} ${token}`).expect(200);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("returns the same response for every unusable credential", async () => {
    const token = await tokenFor(crypto.randomUUID());
    expectRs256(token);
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    const missing = await expectChallenge(listTools());
    const requests = [
      listTools().set("Authorization", `Bearer ${token} extra`),
      listTools().set("Authorization", `Bearer  ${token}`),
      listTools().set("Authorization", `Bearer\t${token}`),
      listTools().set("Authorization", `Basic ${token}`),
      listTools().set("Authorization", "Bearer "),
      listTools().set("Authorization", `Bearer ${token}, Bearer ${token}`),
      listTools().set({ Authorization: [`Bearer ${token}`, `Bearer ${token}`] }),
      listTools().set("Cookie", "better-auth.session_token=web-session"),
      listTools().set("x-api-key", "jii_test"),
      listTools().set("Authorization", `Bearer ${tampered}`),
    ];
    for (const claims of [
      { exp: 1 },
      { aud: "https://example.com/other" },
      { iss: "https://example.com/other" },
      { sub: undefined },
      { sub: "" },
      { azp: "" },
      { cnf: { jkt: Buffer.alloc(32, 1).toString("base64url") } },
    ]) {
      requests.push(
        listTools().set("Authorization", `Bearer ${await tokenFor(crypto.randomUUID(), claims)}`),
      );
    }

    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const kid = crypto.randomUUID();
    await app.database.insert(jwks).values({
      id: kid,
      alg: "EdDSA",
      crv: "Ed25519",
      publicKey: JSON.stringify(publicKey.export({ format: "jwk" })),
      privateKey: "",
      createdAt: new Date(0),
    });
    try {
      const published = await suite.auth.api.getJwks();
      expect(published.keys.some((key) => key.kid === kid && key.alg === "EdDSA")).toBe(true);
      const alternateHeader = Buffer.from(JSON.stringify({ alg: "EdDSA", kid })).toString(
        "base64url",
      );
      const signingInput = `${alternateHeader}.${payload}`;
      const alternateSignature = sign(null, Buffer.from(signingInput), privateKey).toString(
        "base64url",
      );
      requests.push(
        listTools().set("Authorization", `Bearer ${signingInput}.${alternateSignature}`),
      );

      for (const request of requests) {
        await request
          .expect(401, missing.text)
          .expect("WWW-Authenticate", missing.get("WWW-Authenticate") ?? "");
      }
    } finally {
      await app.database.delete(jwks).where(eq(jwks.id, kid));
    }
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("challenges a verified token without read scope with a 403", async () => {
    const token = await tokenFor(crypto.randomUUID(), { scope: "openid" });
    await listTools()
      .set("Authorization", `Bearer ${token}`)
      .expect(403)
      .expect("WWW-Authenticate", /error="insufficient_scope"/);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });
});
