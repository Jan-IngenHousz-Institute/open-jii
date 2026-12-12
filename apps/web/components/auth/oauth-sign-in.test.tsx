import { createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { env } from "~/env";

import type { EmailLoginForm as EmailLoginFormComponent } from "./email-login-form";
import type { OAuthLoginForm as OAuthLoginFormComponent } from "./oauth-login-form";
import type { PasskeyLoginButton as PasskeyLoginButtonComponent } from "./passkey-login-button";

vi.unmock("@repo/auth/client");

const authUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;
const expiryPage = "/en-US/oauth/consent?expired=1";
const assignDocument = vi.fn<(href: string) => void>();
const email = "seed@openjii.local";

let EmailLoginForm: typeof EmailLoginFormComponent;
let OAuthLoginForm: typeof OAuthLoginFormComponent;
let PasskeyLoginButton: typeof PasskeyLoginButtonComponent;

beforeAll(async () => {
  ({ EmailLoginForm } = await import("./email-login-form"));
  ({ OAuthLoginForm } = await import("./oauth-login-form"));
  ({ PasskeyLoginButton } = await import("./passkey-login-button"));
});

beforeEach(() => {
  const location = window.location;
  vi.stubGlobal(
    "window",
    Object.create(window, {
      location: {
        value: {
          get href() {
            return location.href;
          },
          set href(href: string) {
            location.href = href;
          },
          get search() {
            return location.search;
          },
          get hash() {
            return location.hash;
          },
          assign: assignDocument,
        },
      },
    }),
  );
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(null)));
});

function openLogin(expired = false) {
  const exp = Math.floor(Date.now() / 1000) + (expired ? -60 : 60);
  const signedQuery = `client_id=research-app&exp=${exp}&ba_param=client_id&ba_param=exp&ba_param=ba_param&sig=signed`;
  window.history.replaceState(null, "", `/en-US/login?${signedQuery}&callbackUrl=%2Fplatform`);
  return signedQuery;
}

function mockWebAuthn(conditional: boolean) {
  vi.stubGlobal(
    "PublicKeyCredential",
    class {
      static isConditionalMediationAvailable() {
        return Promise.resolve(conditional);
      }
    },
  );

  const empty = new ArrayBuffer(0);
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: {
      get: vi.fn().mockResolvedValue({
        id: "passkey",
        rawId: empty,
        type: "public-key",
        response: { authenticatorData: empty, clientDataJSON: empty, signature: empty },
        getClientExtensionResults: () => ({}),
      }),
    },
  });
  server.use(
    http.get(`${authUrl}/passkey/generate-authenticate-options`, () =>
      HttpResponse.json({ challenge: "Y2hhbGxlbmdl", allowCredentials: [] }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "credentials");
});

it.each([false, true])("returns from email sign-in with expired=%s", async (expired) => {
  const signedQuery = openLogin();
  const sent = vi.fn<(submission: unknown) => void>();
  const verified = vi.fn<(submission: unknown) => void>();
  server.use(
    http.post(`${authUrl}/email-otp/send-verification-otp`, async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json({ success: true });
    }),
    http.post(`${authUrl}/sign-in/email-otp`, async ({ request }) => {
      verified(await request.json());
      return HttpResponse.json({ redirect: true, url: "#provider-return" });
    }),
  );
  const user = userEvent.setup();
  const { router } = render(<EmailLoginForm locale="en-US" callbackUrl="/platform" />);
  await user.type(screen.getByRole("textbox", { name: "auth.email" }), email);
  await user.click(screen.getByRole("button", { name: "auth.continueWithEmail" }));
  await screen.findByRole("heading", { name: "auth.checkEmail" });
  expect(sent).toHaveBeenCalledWith({ email, type: "sign-in" });
  if (expired) {
    openLogin(true);
    server.use(
      http.get(`${authUrl}/get-session`, () =>
        HttpResponse.json(createSession({ user: { email } })),
      ),
    );
  }

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "123456" } });
  if (expired) {
    await waitFor(() => expect(assignDocument).toHaveBeenCalledWith(expiryPage));
    expect(verified).toHaveBeenCalledWith({ email, otp: "123456" });
  } else {
    await waitFor(() => expect(window.location.hash).toBe("#provider-return"));
    expect(verified).toHaveBeenCalledWith({ email, otp: "123456", oauth_query: signedQuery });
    expect(router.push).not.toHaveBeenCalled();
  }
});

it.each([
  { conditional: false, expired: false },
  { conditional: true, expired: false },
  { conditional: false, expired: true },
  { conditional: true, expired: true },
])(
  "returns from passkey sign-in with conditional=$conditional, expired=$expired",
  async ({ conditional, expired }) => {
    const signedQuery = openLogin(expired);
    mockWebAuthn(conditional);
    const verified = vi.fn<(submission: unknown) => void>();
    server.use(
      http.post(`${authUrl}/passkey/verify-authentication`, async ({ request }) => {
        verified(await request.json());
        return HttpResponse.json({ redirect: true, url: "#provider-return" });
      }),
    );

    const { router } = render(
      conditional ? (
        <EmailLoginForm locale="en-US" callbackUrl="/platform" />
      ) : (
        <PasskeyLoginButton locale="en-US" callbackUrl="/platform" />
      ),
    );
    if (!conditional) {
      await userEvent.setup().click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));
    }
    if (expired) {
      await waitFor(() => expect(assignDocument).toHaveBeenCalledWith(expiryPage));
      expect(window.location.hash).toBe("");
    } else {
      await waitFor(() => expect(window.location.hash).toBe("#provider-return"));
      expect(router.push).not.toHaveBeenCalled();
    }
    expect(verified).toHaveBeenCalledOnce();
    const [submission] = verified.mock.calls[0];
    expect(submission).toMatchObject({ response: { id: "passkey" } });
    if (expired) expect(submission).not.toHaveProperty("oauth_query");
    else expect(submission).toHaveProperty("oauth_query", signedQuery);
  },
);

it.each([
  { id: "github", expired: false },
  { id: "orcid", expired: false },
  { id: "github", expired: true },
  { id: "orcid", expired: true },
])("starts $id sign-in with the right return when expired=$expired", async ({ id, expired }) => {
  const signedQuery = openLogin(expired);
  const started = vi.fn<(submission: unknown) => void>();
  server.use(
    http.post(`${authUrl}/sign-in/social`, async ({ request }) => {
      started(await request.json());
      return HttpResponse.json({ redirect: true, url: "#identity-provider" });
    }),
  );

  render(<OAuthLoginForm locale="en-US" provider={{ id, name: id }} callbackUrl="/platform" />);
  await userEvent.setup().click(screen.getByRole("button", { name: `auth.loginWith-${id}` }));

  await waitFor(() => expect(window.location.hash).toBe("#identity-provider"));
  const base = env.NEXT_PUBLIC_BASE_URL;
  expect(started).toHaveBeenCalledWith({
    provider: id,
    callbackURL: `${base}${expired ? expiryPage : "/platform"}`,
    errorCallbackURL: `${base}/login-error`,
    ...(expired ? {} : { oauth_query: signedQuery }),
  });
});

it.each([
  { callbackUrl: "/platform", registered: true, destination: "/platform" },
  { callbackUrl: undefined, registered: true, destination: "/platform" },
  { callbackUrl: undefined, registered: false, destination: "/en-US/register" },
])(
  "returns to $destination after an ordinary email sign-in",
  async ({ callbackUrl, registered, destination }) => {
    const ordinarySession = vi.fn();
    server.use(
      http.post(`${authUrl}/email-otp/send-verification-otp`, () =>
        HttpResponse.json({ success: true }),
      ),
      http.post(`${authUrl}/sign-in/email-otp`, () =>
        HttpResponse.json({ redirect: true, url: "#unexpected" }),
      ),
      http.get(`${authUrl}/get-session`, () => {
        ordinarySession();
        return HttpResponse.json(createSession({ user: { email, registered } }));
      }),
    );

    const user = userEvent.setup();
    const { router } = render(<EmailLoginForm locale="en-US" callbackUrl={callbackUrl} />);
    await user.type(screen.getByRole("textbox", { name: "auth.email" }), email);
    await user.click(screen.getByRole("button", { name: "auth.continueWithEmail" }));
    await screen.findByRole("heading", { name: "auth.checkEmail" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "123456" } });

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(destination));
    expect(router.push).toHaveBeenCalledOnce();
    expect(ordinarySession).toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  },
);

it("keeps the ordinary callback when passkey authentication returns a redirect envelope", async () => {
  mockWebAuthn(false);
  server.use(
    http.post(`${authUrl}/passkey/verify-authentication`, () =>
      HttpResponse.json({ redirect: true, url: "#unexpected" }),
    ),
  );
  const { router } = render(<PasskeyLoginButton locale="en-US" callbackUrl="/platform" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/platform"));
  expect(window.location.hash).toBe("");
});

it.each(["github", "orcid"])(
  "shows the request error when %s refuses the continuation",
  async (id) => {
    openLogin();
    server.use(
      http.post(`${authUrl}/sign-in/social`, () =>
        HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
      ),
    );
    render(<OAuthLoginForm locale="en-US" provider={{ id, name: id }} callbackUrl="/platform" />);
    const button = screen.getByRole("button", { name: `auth.loginWith-${id}` });
    await userEvent.setup().click(button);
    await waitFor(() =>
      expect(assignDocument).toHaveBeenCalledWith("/en-US/oauth/consent?invalid=1"),
    );
    expect(button).toBeEnabled();
  },
);

it("re-enables the social sign-in button after a network failure", async () => {
  openLogin();
  server.use(http.post(`${authUrl}/sign-in/social`, () => HttpResponse.error()));
  const { router } = render(
    <OAuthLoginForm
      locale="en-US"
      provider={{ id: "github", name: "GitHub" }}
      callbackUrl="/platform"
    />,
  );
  const button = screen.getByRole("button", { name: "auth.loginWith-github" });
  await userEvent.setup().click(button);

  await waitFor(() => expect(button).toBeEnabled());
  expect(router.push).not.toHaveBeenCalled();
  expect(window.location.hash).toBe("");
});

it("sends a code and shows the request error when verification refuses the continuation", async () => {
  openLogin();
  server.use(
    http.post(`${authUrl}/email-otp/send-verification-otp`, () =>
      HttpResponse.json({ success: true }),
    ),
    http.post(`${authUrl}/sign-in/email-otp`, () =>
      HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
    ),
  );
  const user = userEvent.setup();
  const { router } = render(<EmailLoginForm locale="en-US" callbackUrl="/platform" />);
  await user.type(screen.getByRole("textbox", { name: "auth.email" }), email);
  await user.click(screen.getByRole("button", { name: "auth.continueWithEmail" }));
  await screen.findByRole("heading", { name: "auth.checkEmail" });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "123456" } });
  await waitFor(() =>
    expect(assignDocument).toHaveBeenCalledWith("/en-US/oauth/consent?invalid=1"),
  );
  expect(router.push).not.toHaveBeenCalled();
});

it.each([false, true])(
  "returns to the request error without a signed expiration (past expiry=%s)",
  async (pastExpiry) => {
    openLogin(pastExpiry);
    const login = new URL(window.location.href);
    login.searchParams.delete("ba_param", "exp");
    window.history.replaceState(null, "", login);
    server.use(
      http.post(`${authUrl}/email-otp/send-verification-otp`, () =>
        HttpResponse.json({ success: true }),
      ),
      http.post(`${authUrl}/sign-in/email-otp`, async ({ request }) => {
        const body: unknown = await request.json();
        if (body && typeof body === "object" && "oauth_query" in body) {
          return HttpResponse.json({ error: "invalid_signature" }, { status: 400 });
        }
        return HttpResponse.json(createSession({ user: { email } }));
      }),
    );
    const user = userEvent.setup();
    const { router } = render(<EmailLoginForm locale="en-US" callbackUrl="/platform" />);
    await user.type(screen.getByRole("textbox", { name: "auth.email" }), email);
    await user.click(screen.getByRole("button", { name: "auth.continueWithEmail" }));
    await screen.findByRole("heading", { name: "auth.checkEmail" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "123456" } });

    await waitFor(() =>
      expect(assignDocument).toHaveBeenCalledWith("/en-US/oauth/consent?invalid=1"),
    );
    expect(router.push).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "shows the request error when passkey verification refuses the continuation (conditional=%s)",
  async (conditional) => {
    openLogin();
    mockWebAuthn(conditional);
    server.use(
      http.post(`${authUrl}/passkey/verify-authentication`, () =>
        HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
      ),
    );
    const { router } = render(
      conditional ? (
        <EmailLoginForm locale="en-US" callbackUrl="/platform" />
      ) : (
        <PasskeyLoginButton locale="en-US" callbackUrl="/platform" />
      ),
    );
    if (!conditional) {
      await userEvent.setup().click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));
    }
    await waitFor(() =>
      expect(assignDocument).toHaveBeenCalledWith("/en-US/oauth/consent?invalid=1"),
    );
    expect(router.push).not.toHaveBeenCalled();
  },
);
