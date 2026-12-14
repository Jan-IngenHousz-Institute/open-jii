import { createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Children, isValidElement } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type ConsentPage from "~/app/[locale]/(auth)/oauth/consent/page";
import type { PublicNavbar as PublicNavbarComponent } from "~/components/navigation/public-navbar";
import { env } from "~/env";
import type { SearchParamType } from "~/util/searchParams";

import { createInstance } from "@repo/i18n/client";
import common from "@repo/i18n/locales/en-US/common.json";

import { OAuthConsentForm } from "./oauth-consent-form";

vi.unmock("@repo/auth/client");
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const i18n = createInstance();
const provider = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth/oauth2`;
const appName = "Research Notebook";
const email = "seed@openjii.local";
const sessionCookie = "better-auth.session_token=researcher";
const sessionUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth/get-session`;

function mountSession(user: { email?: string; id?: string; registered?: boolean } = { email }) {
  const requestHeaders = vi.fn<(headers: Headers) => void>();
  server.use(
    http.get(sessionUrl, ({ request }) => {
      if (!request.headers.has("cookie") && !request.headers.has("x-api-key")) {
        return HttpResponse.json(null);
      }
      requestHeaders(request.headers);
      return HttpResponse.json(createSession({ user }));
    }),
  );
  return requestHeaders;
}

let Page: typeof ConsentPage;
let PublicNavbar: typeof PublicNavbarComponent;

beforeAll(async () => {
  ({ default: Page } = await import("~/app/[locale]/(auth)/oauth/consent/page"));
  ({ PublicNavbar } = await import("~/components/navigation/public-navbar"));
  await i18n.init({
    lng: "en-US",
    resources: { "en-US": { common } },
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
});

beforeEach(() => {
  vi.mocked(headers).mockResolvedValue(new Headers({ cookie: sessionCookie }));
  mountSession();
  server.use(http.get(`${provider}/get-consents`, () => HttpResponse.json([])));
});

afterEach(() => {
  vi.mocked(headers).mockReset();
  vi.mocked(redirect).mockReset();
});

function request(overrides: Record<string, SearchParamType> = {}) {
  const signedParams = {
    client_id: "research-app",
    scope: "openid openjii:read",
    redirect_uri: "https://research-app.example/callback",
    response_type: "code",
    state: "research-state",
    exp: String(Math.floor(Date.now() / 1000) + 60),
  };
  return {
    ...signedParams,
    ba_param: [...Object.keys(signedParams), "ba_param"],
    sig: "signed",
    ...overrides,
  };
}

function offerWrites(enabled: boolean) {
  server.use(
    http.get(`${env.NEXT_PUBLIC_API_URL}/api/v1/auth/.well-known/oauth-authorization-server`, () =>
      HttpResponse.json({
        scopes_supported: enabled ? ["openjii:read", "openjii:write"] : ["openjii:read"],
      }),
    ),
  );
}

function mountApp(status = 200) {
  offerWrites(true);
  const lookup = vi.fn();
  server.use(
    http.post(`${provider}/public-client-prelogin`, async ({ request }) => {
      const body = z
        .object({ client_id: z.string(), oauth_query: z.string() })
        .parse(await request.json());
      lookup(body.client_id, new URLSearchParams(body.oauth_query).get("sig"));
      return HttpResponse.json({ client_name: appName }, { status });
    }),
  );
  return lookup;
}

async function showConsent(searchParams: Record<string, SearchParamType> = request()) {
  const page: ReactElement<{ children: ReactNode }> = await Page({
    params: Promise.resolve({ locale: "en-US" }),
    searchParams: Promise.resolve(searchParams),
  });
  // Resolve the async server component before rendering its output in jsdom.
  const children = await Promise.all(
    Children.toArray(page.props.children).map(async (child) =>
      isValidElement<ComponentProps<typeof PublicNavbar>>(child) && child.type === PublicNavbar
        ? PublicNavbar(child.props)
        : child,
    ),
  );
  return render(<I18nextProvider i18n={i18n}>{Children.toArray(children)}</I18nextProvider>);
}

describe("App consent", () => {
  it("names the app and account and shows the read permission", async () => {
    const lookup = mountApp();
    await showConsent();

    expect(lookup).toHaveBeenCalledWith("research-app", "signed");
    expect(screen.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
    expect(screen.getByText(`openJII account: ${email}`)).toBeVisible();
    const items = within(screen.getByRole("main")).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(common.auth.consent.share.replaceAll("{{app}}", appName));

    const user = userEvent.setup();
    screen.getByRole("button", { name: "Approve" }).focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Decline" })).toHaveFocus();
  });

  it.each([false, true])(
    "sends only the scopes the researcher selected (write %s)",
    async (selected) => {
      mountApp();
      const approve = vi.fn();
      server.use(
        http.post(`${provider}/consent`, async ({ request }) => {
          approve(await request.json());
          return HttpResponse.json({
            redirect: true,
            url: "https://research-app.example/callback?code=approved&state=research-state",
          });
        }),
      );
      await showConsent(request({ scope: "openid openjii:read openjii:write" }));
      const checkbox = screen.getByRole("checkbox", { name: /Allow changes/ });
      expect(checkbox).not.toBeChecked();
      const user = userEvent.setup();
      if (selected) await user.click(checkbox);
      await user.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() =>
        expect(approve).toHaveBeenCalledWith(
          expect.objectContaining({
            scope: selected ? "openid openjii:read openjii:write" : "openid openjii:read",
          }),
        ),
      );
    },
  );

  it("starts renewal unchecked and explains the effect on existing write access", async () => {
    mountApp();
    server.use(
      http.get(`${provider}/get-consents`, () =>
        HttpResponse.json([
          { clientId: "research-app", userId: createSession().user.id, hasWriteGrant: true },
        ]),
      ),
    );
    await showConsent(request({ scope: "openid openjii:read openjii:write", prompt: "consent" }));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(
      screen.getByText(/share your work, devices, device groups and calibration definitions/),
    ).toBeVisible();
    expect(screen.getByText(common.auth.consent.removeWrites)).toBeVisible();
  });
  it("warns before replacing a write grant with an unrelated read request", async () => {
    mountApp();
    server.use(
      http.get(`${provider}/get-consents`, () =>
        HttpResponse.json([
          { clientId: "research-app", userId: createSession().user.id, hasWriteGrant: true },
        ]),
      ),
    );
    await showConsent();
    expect(screen.getByText(common.auth.consent.loseWrites)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("hides write permission for an earlier request when writes are disabled", async () => {
    mountApp();
    offerWrites(false);
    await showConsent(request({ scope: "openid openjii:read openjii:write" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("refuses a checked write request if writes were disabled after rendering", async () => {
    mountApp();
    await showConsent(request({ scope: "openid openjii:read openjii:write" }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox"));
    offerWrites(false);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(common.auth.consent.invalidRequest);
  });

  it("uses the displayed researcher's cookie for the session and approval", async () => {
    mountApp();
    const lookups = mountSession({ email, id: "cookie-researcher" });
    vi.mocked(headers).mockResolvedValue(
      new Headers({ cookie: sessionCookie, "x-api-key": "another-researcher" }),
    );
    const approve = vi.fn<(headers: Headers) => void>();
    server.use(
      http.post(`${provider}/consent`, ({ request }) => {
        approve(request.headers);
        return HttpResponse.json({
          redirect: true,
          url: "com.example.notebook:/callback?code=approved&state=research-state",
        });
      }),
    );

    await showConsent(request({ redirect_uri: "com.example.notebook:/callback" }));
    expect(screen.getByText(`openJII account: ${email}`)).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("heading", { name: "App approved" })).toBeVisible();
    expect(lookups).toHaveBeenCalledTimes(2);
    expect(approve).toHaveBeenCalledOnce();
    for (const [headers] of [...lookups.mock.calls, ...approve.mock.calls]) {
      expect(headers.get("cookie")).toBe(sessionCookie);
      expect(headers.get("x-api-key")).toBeNull();
    }
  });

  it("asks the researcher to sign in when there is no session cookie", async () => {
    const lookups = mountSession();
    vi.mocked(headers).mockResolvedValue(new Headers({ "x-api-key": "another-researcher" }));
    vi.mocked(redirect).mockImplementation((destination) => {
      throw new Error(destination);
    });

    await expect(showConsent()).rejects.toThrow(/^\/en-US\/login\?/);
    expect(lookups).not.toHaveBeenCalled();
  });

  it("asks the researcher to sign in when the session lookup loses its connection", async () => {
    server.use(http.get(sessionUrl, () => HttpResponse.error()));
    vi.mocked(redirect).mockImplementation((destination) => {
      throw new Error(destination);
    });

    await expect(showConsent()).rejects.toThrow(/^\/en-US\/login\?/);
  });

  it.each([
    ["openid", []],
    ["openjii:read openjii:write", [common.auth.consent.share.replaceAll("{{app}}", appName)]],
    ["openid profile", ["Can see your name and, if you have one, your profile picture"]],
    ["openid offline_access", ["Stays connected after you sign out"]],
    [
      "offline_access profile openid openjii:read",
      [
        common.auth.consent.share.replaceAll("{{app}}", appName),
        "Can see your name and, if you have one, your profile picture",
        "Stays connected after you sign out",
      ],
    ],
  ])("shows only the requested permissions in order for %s", async (scope, permissions) => {
    mountApp();
    await showConsent(request({ scope }));
    expect(screen.queryAllByRole("listitem").map((item) => item.textContent)).toEqual(permissions);
  });

  it("shows a metadata client's host, a different redirect host and its unverified status", async () => {
    server.use(
      http.post(`${provider}/public-client-prelogin`, () =>
        HttpResponse.json({ client_name: "Research\u202e Notebook" }),
      ),
    );
    await showConsent(request({ client_id: "https://app.example/client.json" }));

    expect(screen.getByRole("heading", { name: "Connect Research Notebook" })).toBeVisible();
    expect(screen.getByText("Unverified app")).toBeVisible();
    expect(screen.getByText("App from app.example")).toBeVisible();
    expect(screen.getByText("Returns to research-app.example")).toBeVisible();
  });

  it("warns when the redirect returns to a local service", async () => {
    mountApp();
    await showConsent(request({ redirect_uri: "http://127.0.0.1:3080/callback" }));

    expect(screen.getByText("Returns to 127.0.0.1:3080")).toBeVisible();
    expect(
      screen.getByText("This request returns to a service running on your device."),
    ).toBeVisible();
  });

  it.each([404, 500])("shows a readable error when the app lookup returns %s", async (status) => {
    mountApp(status);
    await showConsent();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not load information about this app",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it.each([
    ["loses its connection", () => HttpResponse.error()],
    ["returns a blank name", () => HttpResponse.json({ client_name: " " })],
  ])("shows a readable error when the app lookup %s", async (_reason, response) => {
    server.use(http.post(`${provider}/public-client-prelogin`, response));
    await showConsent();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not load information about this app",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows no app or approval controls when the server refuses the signature", async () => {
    const lookup = mountApp(401);
    await showConsent(request({ sig: "invalid" }));

    expect(lookup).toHaveBeenCalledWith("research-app", "invalid");
    expect(screen.getByRole("alert")).toHaveTextContent("missing, invalid, or expired");
    expect(screen.queryByText(appName)).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it.each([
    ["missing", () => ({})],
    ["repeated app", () => request({ client_id: ["other-app", "research-app"] })],
    ["repeated permissions", () => request({ scope: ["openjii:read", "openjii:write"] })],
    ["unlabeled permission", () => request({ scope: "openjii:read openjii:future" })],
    ["write permission", () => request({ scope: "openjii:write" })],
    ["unsupported email permission", () => request({ scope: "openid email" })],
    ["invalid expiration", () => request({ exp: "tomorrow" })],
    ["unsupported response type", () => request({ response_type: "token" })],
    [
      "explicit profile claims",
      () => {
        const signed = request();
        return {
          ...signed,
          ba_param: [...signed.ba_param, "claims"],
          claims: '{"userinfo":{"name":null}}',
        };
      },
    ],
  ])("has no approval controls for a %s request", async (_label, params) => {
    const lookup = mountApp();
    await showConsent(params());

    expect(lookup).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("missing, invalid, or expired");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it.each([request({ exp: "1" }), { expired: "1" }])(
    "shows an expired request after sign-in without contacting the app",
    async (searchParams) => {
      const lookup = mountApp();
      await showConsent(searchParams);
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This request has expired. Start a new connection from the app.",
      );
      expect(lookup).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    },
  );

  it.each([
    { button: "Approve", accept: true, callback: "?code=issued&state=research-state" },
    { button: "Decline", accept: false, callback: "?error=access_denied&state=research-state" },
  ])(
    "submits and follows the provider response on $button",
    async ({ button, accept, callback }) => {
      mountApp();
      const submit = vi.fn<(submission: unknown) => void>();
      window.history.replaceState(null, "", `/callback${callback}`);
      const redirectUrl = `${window.location.href}#returned`;
      server.use(
        http.post(`${provider}/consent`, async ({ request }) => {
          submit(await request.json());
          return HttpResponse.json({ redirect: true, url: redirectUrl });
        }),
      );
      const params = request({
        redirect_uri: new URL("/callback#returned", window.location.href).href,
        callbackUrl: "https://unrelated.example",
      });
      await showConsent(params);
      await userEvent.setup().click(screen.getByRole("button", { name: button }));

      await waitFor(() => expect(window.location.hash).toBe("#returned"));
      expect(submit).toHaveBeenCalledOnce();
      const [submission] = submit.mock.calls[0];
      if (!submission || typeof submission !== "object" || !("accept" in submission)) {
        throw new Error("Missing consent submission");
      }
      expect(submission.accept).toBe(accept);
      if (!("oauth_query" in submission) || typeof submission.oauth_query !== "string") {
        throw new Error("Missing signed query");
      }
      const sentQuery = new URLSearchParams(submission.oauth_query);
      expect(sentQuery.get("client_id")).toBe("research-app");
      expect(sentQuery.get("scope")).toBe("openid openjii:read");
      expect(sentQuery.getAll("ba_param")).toEqual(params.ba_param);
      expect(sentQuery.get("sig")).toBe("signed");
      expect(sentQuery.has("callbackUrl")).toBe(false);
    },
  );

  it.each([
    { button: "Approve", callback: "code=issued" },
    { button: "Decline", callback: "error=access_denied" },
  ])(
    "returns to the app on $button when the signed state is empty",
    async ({ button, callback }) => {
      mountApp();
      window.history.replaceState(null, "", `/callback?${callback}`);
      const redirectUri = new URL("/callback#returned", window.location.href).href;
      server.use(
        http.post(`${provider}/consent`, async ({ request }) => {
          const submission: unknown = await request.json();
          if (
            !submission ||
            typeof submission !== "object" ||
            !("oauth_query" in submission) ||
            typeof submission.oauth_query !== "string"
          ) {
            throw new Error("Missing signed query");
          }
          expect(new URLSearchParams(submission.oauth_query).get("state")).toBe("");
          return HttpResponse.json({ redirect: true, url: `${window.location.href}#returned` });
        }),
      );
      await showConsent(request({ redirect_uri: redirectUri, state: "" }));
      await userEvent.setup().click(screen.getByRole("button", { name: button }));

      await waitFor(() => expect(window.location.hash).toBe("#returned"));
      expect(new URL(window.location.href).searchParams.has("state")).toBe(false);
    },
  );

  it.each([
    [400, "missing, invalid, or expired"],
    [503, "could not confirm your response"],
  ])("ends the request without navigation when submission returns %s", async (status, message) => {
    mountApp();
    const previousUrl = window.location.href;
    server.use(http.post(`${provider}/consent`, () => new HttpResponse(null, { status })));
    await showConsent();
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(window.location.href).toBe(previousUrl);
  });

  it.each([
    ["the provider connection drops", () => HttpResponse.error()],
    [
      "the provider reply does not contain a code",
      () =>
        HttpResponse.json({
          redirect: true,
          url: "https://research-app.example/callback?state=research-state",
        }),
    ],
  ])("cannot confirm approval when %s", async (_reason, response) => {
    mountApp();
    const previousUrl = window.location.href;
    server.use(http.post(`${provider}/consent`, response));

    await showConsent();
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm your response");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(window.location.href).toBe(previousUrl);
  });

  it("cannot confirm approval when the browser loses its connection to the server action", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <OAuthConsentForm
          app={{
            name: appName,
            email,
            redirectHost: "research-app.example",
            localRedirect: false,
            permissionKeys: ["auth.consent.read"],
          }}
          submitAction={() => Promise.reject(new TypeError("Failed to fetch"))}
        />
      </I18nextProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm your response");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("asks the researcher to restart if the signed-in account changes", async () => {
    mountApp();
    const submit = vi.fn();
    server.use(
      http.post(`${provider}/consent`, () => {
        submit();
        return HttpResponse.json({
          redirect: true,
          url: "https://research-app.example/?code=fixture",
        });
      }),
    );
    await showConsent();
    mountSession({ id: "another-researcher" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You are now signed in as someone else",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    {
      button: "Approve",
      redirectUri: "com.example.notebook:/callback?tenant=field",
      returned: "com.example.notebook:/callback?tenant=field&code=issued&state=research-state",
      title: "App approved",
    },
    {
      button: "Decline",
      redirectUri: "com.example.notebook:/callback",
      returned: "com.example.notebook:/callback?error=access_denied&state=research-state",
      title: "App declined",
    },
    {
      button: "Approve",
      redirectUri: "http://127.0.0.1:49153/callback?tenant=field&tenant=lab&tenant=field&hint=",
      returned:
        "http://127.0.0.1:49153/callback?tenant=lab&tenant=field&code=issued&state=research-state&tenant=field&hint=&iss=https%3A%2F%2Fopenjii.example",
      title: "App approved",
    },
  ])(
    "settles $button at the requested return address $redirectUri",
    async ({ button, redirectUri, returned, title }) => {
      mountApp();
      server.use(
        http.post(`${provider}/consent`, () =>
          HttpResponse.json({ redirect: true, url: returned }),
        ),
      );
      await showConsent(request({ redirect_uri: redirectUri }));
      await userEvent.setup().click(screen.getByRole("button", { name: button }));

      expect(await screen.findByRole("heading", { name: title })).toBeVisible();
      expect(screen.getByText("You can return to the app.")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    },
  );

  it.each([
    ["changed fixed value", "tenant=other&tenant=field&state=research-state"],
    ["missing fixed value", "tenant=field&state=research-state"],
    ["extra fixed value", "tenant=field&tenant=field&tenant=field&state=research-state"],
    ["unknown parameter", "tenant=field&tenant=field&extra=1&state=research-state"],
    ["wrong state", "tenant=field&tenant=field&state=other"],
    ["repeated state", "tenant=field&tenant=field&state=research-state&state=other"],
    [
      "decline parameter on approval",
      "tenant=field&tenant=field&state=research-state&error_uri=other",
    ],
  ])("stays on the page when the approval return has a %s", async (_label, returnedQuery) => {
    mountApp();
    const previousUrl = window.location.href;
    server.use(
      http.post(`${provider}/consent`, () =>
        HttpResponse.json({
          redirect: true,
          url: `https://research-app.example/callback?code=issued&${returnedQuery}`,
        }),
      ),
    );
    await showConsent(
      request({ redirect_uri: "https://research-app.example/callback?tenant=field&tenant=field" }),
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm your response");
    expect(window.location.href).toBe(previousUrl);
  });

  it.each(["code", "state", "iss", "error", "error_description", "error_uri"])(
    "refuses an app return address containing the response parameter %s",
    async (name) => {
      const lookup = mountApp();
      await showConsent(
        request({ redirect_uri: `https://research-app.example/callback?${name}=fixed` }),
      );
      expect(screen.getByRole("alert")).toHaveTextContent("missing, invalid, or expired");
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(lookup).not.toHaveBeenCalled();
    },
  );

  it("shows a request error when a decline cannot be returned to the app", async () => {
    mountApp();
    const previousUrl = window.location.href;
    server.use(
      http.post(`${provider}/consent`, () =>
        HttpResponse.json({
          redirect: true,
          url: `${env.NEXT_PUBLIC_API_URL}/api/v1/auth/error?error=access_denied&state=research-state`,
        }),
      ),
    );

    await showConsent();
    await userEvent.setup().click(screen.getByRole("button", { name: "Decline" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("missing, invalid, or expired");
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(window.location.href).toBe(previousUrl);
  });

  it("preserves the provider request while a new user completes registration", async () => {
    mountApp();
    mountSession({ email, registered: false });
    const navigation = new Error("Redirect");
    vi.mocked(redirect).mockImplementation(() => {
      throw navigation;
    });

    await expect(showConsent()).rejects.toThrow(navigation);
    const registration = new URL(vi.mocked(redirect).mock.calls[0][0], "http://localhost");
    const next = new URL(registration.searchParams.get("callbackUrl") ?? "", registration);
    expect(registration.pathname).toBe("/en-US/register");
    expect(next.pathname).toBe("/en-US/oauth/consent");
    expect(next.searchParams.get("client_id")).toBe("research-app");
    expect(next.searchParams.get("sig")).toBe("signed");
  });
});
