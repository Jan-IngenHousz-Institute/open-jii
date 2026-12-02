import { afterEach, beforeAll, expect, it, vi } from "vitest";

import type * as WebAuth from "./client.web.ts";

const backendOrigin = "https://api.openjii.example";
const authEndpoint = backendOrigin + "/api/v1/auth";
const email = "researcher@example.org";
const credentials = { email, otp: "123456" };
const returnToApp = { redirect: true, url: "https://notebook.example/callback?code=issued" };

let webAuth: typeof WebAuth;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", backendOrigin + "///");
  try {
    webAuth = await import("./client.web.ts");
  } finally {
    vi.unstubAllEnvs();
  }
});

afterEach(() => vi.unstubAllGlobals());

function openLogin(request?: "active" | "expired") {
  const signedQuery = new URLSearchParams();
  if (request) {
    const expiry = Math.floor(Date.now() / 1000) + (request === "active" ? 60 : -60);
    signedQuery.set("client_id", "notebook");
    signedQuery.set("exp", String(expiry));
    for (const name of ["client_id", "exp", "ba_param"]) signedQuery.append("ba_param", name);
    signedQuery.set("sig", "signed");
  }
  const location = new URL("https://openjii.example/en-US/login");
  location.search = signedQuery.toString();
  location.searchParams.set("callbackUrl", "/platform");
  vi.stubGlobal("window", { location });
  return { location, signedQuery: signedQuery.toString() };
}

function respondWith(data: object, status = 200) {
  const requests: Request[] = [];
  const customFetchImpl: typeof fetch = (input, init) => {
    requests.push(new Request(input, init));
    return Promise.resolve(Response.json(data, { status }));
  };
  return { requests, customFetchImpl };
}

it("includes the signed request when verifying an email code", async () => {
  const { location, signedQuery } = openLogin("active");
  const { requests, customFetchImpl } = respondWith(returnToApp);

  const result = await webAuth.authClient.signIn.emailOtp({
    ...credentials,
    fetchOptions: { customFetchImpl },
  });

  expect(requests.map(({ url, method }) => [url, method])).toEqual([
    [authEndpoint + "/sign-in/email-otp", "POST"],
  ]);
  expect(await requests[0].json()).toEqual({ ...credentials, oauth_query: signedQuery });
  expect(location.href).toBe(returnToApp.url);
  expect(webAuth.didFollowAppRedirect(result.data)).toBe(true);
});

it("includes the signed request in passkey verification, while fetching options without it", async () => {
  const { location, signedQuery } = openLogin("active");
  const options = respondWith({ challenge: "Y2hhbGxlbmdl", allowCredentials: [] });
  const verification = respondWith(returnToApp);
  const credential = { response: { id: "passkey", type: "public-key" } };

  await webAuth.authClient.$fetch("/passkey/generate-authenticate-options", {
    method: "GET",
    customFetchImpl: options.customFetchImpl,
  });
  const result = await webAuth.authClient.$fetch("/passkey/verify-authentication", {
    method: "POST",
    body: credential,
    customFetchImpl: verification.customFetchImpl,
  });

  expect(options.requests[0].url).toBe(authEndpoint + "/passkey/generate-authenticate-options");
  expect(options.requests[0].body).toBeNull();
  expect(verification.requests[0].url).toBe(authEndpoint + "/passkey/verify-authentication");
  expect(await verification.requests[0].json()).toEqual({
    ...credential,
    oauth_query: signedQuery,
  });
  expect(location.href).toBe(returnToApp.url);
  expect(webAuth.didFollowAppRedirect(result.data)).toBe(true);
});

it.each(["github", "orcid"])(
  "includes the signed request when starting %s sign-in",
  async (provider) => {
    const { location, signedQuery } = openLogin("active");
    const redirect = { redirect: true, url: `https://${provider}.example/authorize` };
    const { requests, customFetchImpl } = respondWith(redirect);
    const callbackURL = "https://openjii.example/platform";

    const result = await webAuth.authClient.signIn.social({
      provider,
      callbackURL,
      fetchOptions: { customFetchImpl },
    });

    expect(requests[0].url).toBe(authEndpoint + "/sign-in/social");
    expect(await requests[0].json()).toEqual({ provider, callbackURL, oauth_query: signedQuery });
    expect(location.href).toBe(redirect.url);
    expect(webAuth.didFollowAppRedirect(result.data)).toBe(false);
  },
);

it("sends an email code without including the signed request", async () => {
  openLogin("active");
  const { requests, customFetchImpl } = respondWith({ success: true });

  const result = await webAuth.authClient.emailOtp.sendVerificationOtp({
    email,
    type: "sign-in",
    fetchOptions: { customFetchImpl },
  });

  expect(requests[0].url).toBe(authEndpoint + "/email-otp/send-verification-otp");
  expect(await requests[0].json()).toEqual({ email, type: "sign-in" });
  expect(result.data).toEqual({ success: true });
});

it.each([undefined, "expired"] as const)(
  "keeps the login address after a credential redirect with request=%s",
  async (request) => {
    const { location } = openLogin(request);
    const loginUrl = location.href;
    const { requests, customFetchImpl } = respondWith(returnToApp);

    const result = await webAuth.authClient.signIn.emailOtp({
      ...credentials,
      fetchOptions: { customFetchImpl },
    });

    expect(webAuth.hasOAuthRequest()).toBe(request !== undefined);
    expect(webAuth.hasExpiredOAuthRequest()).toBe(request === "expired");
    expect(await requests[0].json()).toEqual(credentials);
    expect(location.href).toBe(loginUrl);
    expect(webAuth.didFollowAppRedirect(result.data)).toBe(false);
  },
);

it.each(["javascript:void(0)", "https://["])(
  "keeps the login address when a credential redirect cannot use %s",
  async (url) => {
    const { location, signedQuery } = openLogin("active");
    const loginUrl = location.href;
    const { requests, customFetchImpl } = respondWith({ redirect: true, url });

    const result = await webAuth.authClient.signIn.emailOtp({
      ...credentials,
      fetchOptions: { customFetchImpl },
    });

    expect(await requests[0].json()).toEqual({ ...credentials, oauth_query: signedQuery });
    expect(location.href).toBe(loginUrl);
    expect(webAuth.didFollowAppRedirect(result.data)).toBe(false);
  },
);

it("returns the provider continuation error without navigating", async () => {
  const { location, signedQuery } = openLogin("active");
  const loginUrl = location.href;
  const { requests, customFetchImpl } = respondWith({ error: "invalid_signature" }, 400);

  const result = await webAuth.authClient.signIn.emailOtp({
    ...credentials,
    fetchOptions: { customFetchImpl },
  });

  expect(await requests[0].json()).toEqual({ ...credentials, oauth_query: signedQuery });
  expect(result.error).toMatchObject({ error: "invalid_signature", status: 400 });
  expect(location.href).toBe(loginUrl);
  expect(webAuth.didFollowAppRedirect(result.data)).toBe(false);
});

it("returns the authentication response when used outside a browser", async () => {
  const { requests, customFetchImpl } = respondWith(returnToApp);

  const result = await webAuth.authClient.signIn.emailOtp({
    ...credentials,
    fetchOptions: { customFetchImpl },
  });

  expect(await requests[0].json()).toEqual(credentials);
  expect(result.data).toEqual(returnToApp);
  expect(webAuth.didFollowAppRedirect(result.data)).toBe(false);
});
