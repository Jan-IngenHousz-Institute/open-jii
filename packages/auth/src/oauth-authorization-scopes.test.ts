import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";

import { localAppMetadata } from "./mcp.ts";
import { defaultScopeContext, withSharedAppConsent } from "./oauth-authorization-scopes.ts";

const defaultScope = "openid offline_access openjii:read";
const request = { client_id: "research-app", response_type: "code" };

describe("defaultScopeContext", () => {
  it.each([
    ["no scope", request],
    ["an empty scope", { ...request, scope: "" }],
    ["a whitespace-only scope", { ...request, scope: " \t " }],
  ])("gives the default permissions to a request with %s", (_, parameters) => {
    expect(defaultScopeContext({ method: "GET", query: parameters })).toEqual({
      query: { ...request, scope: defaultScope },
    });
    expect(defaultScopeContext({ method: "POST", body: parameters })).toEqual({
      body: { ...request, scope: defaultScope },
    });
  });

  it.each([
    ["a present scope", { ...request, scope: "openid openjii:read openjii:write" }],
    ["a repeated scope", { ...request, scope: ["openid", "openjii:read"] }],
  ])("leaves a request with %s to the provider", (_, parameters) => {
    expect(defaultScopeContext({ method: "GET", query: parameters })).toBeUndefined();
    expect(defaultScopeContext({ method: "POST", body: parameters })).toBeUndefined();
  });

  it("reads the query of a GET and the form of a POST", () => {
    const query = { ...request, scope: "openid" };

    expect(defaultScopeContext({ method: "GET", query, body: request })).toBeUndefined();
    expect(defaultScopeContext({ method: "POST", query, body: request })).toEqual({
      body: { ...request, scope: defaultScope },
    });
  });

  it("gives the default permissions to a request without parameters", () => {
    expect(defaultScopeContext({ method: "POST" })).toEqual({ body: { scope: defaultScope } });
  });
});

describe("withSharedAppConsent", () => {
  const shared = { ...request, client_id: localAppMetadata.client_id };

  it.each([
    [undefined, "consent"],
    ["", "consent"],
    ["login", "login consent"],
    ["consent", "consent"],
  ])("asks for approval when the shared app sends the prompt %j", (prompt, expected) => {
    expect(withSharedAppConsent({ ...shared, prompt })).toEqual({ ...shared, prompt: expected });
  });

  it("refuses to connect the shared app without a page", () => {
    expect(() => withSharedAppConsent({ ...shared, prompt: "none" })).toThrow(APIError);
  });

  it("leaves an app with its own client ID alone", () => {
    const own = { ...request, prompt: "none" };
    expect(withSharedAppConsent(own)).toBe(own);
  });
});
