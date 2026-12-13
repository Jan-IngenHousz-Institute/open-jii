import { afterEach, expect, it, vi } from "vitest";

import { checkOpenjiiMembership, checkOpenjiiSession } from "./openjii-session.server.ts";

const config = {
  adminOrgId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  authUrl: "https://api.openjii.org/api/v1/auth",
  cookieName: "__Secure-better-auth.prod.session_token",
  loginUrl: "https://openjii.org/login",
};
const cookie = `${config.cookieName}=private-cookie`;
const answer = {
  session: {
    userId: "subject",
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    token: "private-token",
  },
  user: {
    id: "subject",
    email: "person@example.invalid",
    name: "Person",
    emailVerified: true,
    registered: false,
    image: null,
  },
};
afterEach(() => vi.unstubAllGlobals());
it("forwards only the exact token cookie and discards all session secrets", async () => {
  const fetch = vi.fn().mockResolvedValue(
    Response.json(answer, {
      headers: { "Set-Cookie": "upstream=never-relay" },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const result = await checkOpenjiiSession(
    config,
    new Headers({
      cookie: `jii-assets.session_token=equipment; ${cookie}; __Secure-better-auth.prod.session_data=never-forward; other=unrelated`,
    }),
  );
  expect(result).toEqual({ status: "valid", user: answer.user });
  const [url, options] = fetch.mock.calls[0];
  expect(String(url)).toBe(
    `${config.authUrl}/get-session?disableCookieCache=true&disableRefresh=true`,
  );
  expect(options.headers).toEqual({ Cookie: cookie });
  expect(options.redirect).toBe("error");
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.stringify(result)).not.toContain("private-");
});
it("treats absent, duplicate, expired and null sessions as invalid", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json(null));
  vi.stubGlobal("fetch", fetch);
  expect(await checkOpenjiiSession(config, new Headers())).toEqual({
    status: "invalid",
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(
    await checkOpenjiiSession(config, new Headers({ cookie: `${cookie}; ${cookie}` })),
  ).toEqual({ status: "invalid" });
  expect(fetch).not.toHaveBeenCalled();
  expect(await checkOpenjiiSession(config, new Headers({ cookie }))).toEqual({
    status: "invalid",
  });
  fetch.mockResolvedValue(
    Response.json({
      ...answer,
      session: { ...answer.session, expiresAt: "2000-01-01T00:00:00.000Z" },
    }),
  );
  expect(await checkOpenjiiSession(config, new Headers({ cookie }))).toEqual({
    status: "invalid",
  });
});
it("treats outages, redirects, rate limits and malformed answers as unavailable without logging their contents", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const response of [
      Response.json(answer, { status: 500 }),
      Response.json(answer, { status: 401 }),
      Response.json(null, { status: 201 }),
      Response.json(answer, { status: 403 }),
      Response.json(answer, { status: 429 }),
      Response.json({ token: "private-answer" }),
      new Response("private-body", { status: 302 }),
    ]) {
      fetch.mockResolvedValue(response);
      expect(await checkOpenjiiSession(config, new Headers({ cookie }))).toEqual({
        status: "unavailable",
      });
    }
    fetch.mockRejectedValue(new Error("private-cookie private-token private-answer"));
    expect(await checkOpenjiiSession(config, new Headers({ cookie }))).toEqual({
      status: "unavailable",
    });
    expect(log.mock.calls).toEqual(Array(8).fill(["openjii_check_unavailable"]));
  } finally {
    log.mockRestore();
  }
});
it("checks one organization and accepts only a documented non-member refusal", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ role: "member" }));
  vi.stubGlobal("fetch", fetch);
  expect(await checkOpenjiiMembership(config, new Headers({ cookie }), "jii-id")).toBe("member");
  expect(String(fetch.mock.calls[0][0])).toBe(
    `${config.authUrl}/organization/get-active-member-role?organizationId=jii-id`,
  );
  fetch.mockResolvedValue(
    Response.json({ code: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION" }, { status: 403 }),
  );
  expect(await checkOpenjiiMembership(config, new Headers({ cookie }), "jii-id")).toBe("nonmember");
  fetch.mockResolvedValue(Response.json({ code: "unexpected" }, { status: 403 }));
  expect(await checkOpenjiiMembership(config, new Headers({ cookie }), "jii-id")).toBe(
    "unavailable",
  );
});

it("forwards only the configured session when the browser sends both hosted cookies", async () => {
  const dev = {
    authUrl: "https://api.dev.openjii.org/api/v1/auth",
    cookieName: "__Secure-better-auth.dev.session_token",
    loginUrl: "https://dev.openjii.org/login",
    adminOrgId: "2ec3531a-d938-408b-ab77-6cd47ad86e59",
  };
  const fetch = vi.fn().mockImplementation(() => Response.json(answer));
  vi.stubGlobal("fetch", fetch);
  const devCookie = `${dev.cookieName}=dev-fixture`;
  for (const pair of [`${cookie}; ${devCookie}`, `${devCookie}; ${cookie}`]) {
    expect((await checkOpenjiiSession(dev, new Headers({ cookie: pair }))).status).toBe("valid");
    expect(fetch.mock.lastCall?.[1].headers).toEqual({ Cookie: devCookie });
    expect((await checkOpenjiiSession(config, new Headers({ cookie: pair }))).status).toBe("valid");
    expect(fetch.mock.lastCall?.[1].headers).toEqual({ Cookie: cookie });
  }
  expect((await checkOpenjiiSession(dev, new Headers({ cookie }))).status).toBe("invalid");
  expect((await checkOpenjiiSession(config, new Headers({ cookie: devCookie }))).status).toBe(
    "invalid",
  );
  expect(fetch).toHaveBeenCalledTimes(4);
});
