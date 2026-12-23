import { createSession, createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { TermsAndConditionsDialog } from "~/components/auth/terms-and-conditions-dialog";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";

import { contract } from "@repo/api/contract";

import RegisterPage from "./page";

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: ({ isAuthPage }: { isAuthPage?: boolean }) => (
    <nav aria-label={isAuthPage ? "main navigation" : "navigation that may wait"} />
  ),
}));
vi.mock("~/components/auth/auth-hero-section", () => ({
  AuthHeroSection: () => <section aria-label="auth hero" />,
}));
vi.mock("~/components/auth/public-auth-page", () => ({
  PublicAuthPage: ({ callback, children }: { callback: string; children: ReactNode }) => (
    <main aria-label="public look">
      <p>after signing in: {callback}</p>
      {children}
    </main>
  ),
}));
vi.mock("~/components/cms/public-home/load-public-home", () => ({
  isPublicSiteLaunched: vi.fn(() => Promise.resolve(false)),
}));
vi.mock("~/components/auth/registration-form", () => ({
  RegistrationForm: ({ emailOnly }: { emailOnly?: boolean }) => (
    <form aria-label={emailOnly ? "registration email" : "registration"} />
  ),
}));
vi.mock("~/components/auth/terms-and-conditions-dialog", () => ({
  TermsAndConditionsDialog: vi.fn(() => Promise.resolve({ terms: [] })),
}));

describe("RegisterPage", () => {
  const props = {
    params: Promise.resolve({ locale: "en-US" }),
    searchParams: Promise.resolve({}),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    server.mount(contract.users.getUserProfile, { body: createUserProfileResponse() });
    vi.mocked(auth).mockResolvedValue(createSession({ user: { registered: false } }));
  });

  it("redirects to login when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue(null);
    await RegisterPage(props).catch(() => undefined);
    expect(redirect).toHaveBeenCalledWith(
      `/en-US/login?callbackUrl=${encodeURIComponent("/en-US/register?callbackUrl=%2Fplatform")}`,
    );
  });

  it("redirects to platform when already registered", async () => {
    vi.mocked(auth).mockResolvedValue(createSession());
    await RegisterPage(props);
    expect(redirect).toHaveBeenCalledWith("/en-US/platform");
  });

  it.each([
    ["http://localhost:3100/login/openjii", "http://localhost:3100/login/openjii"],
    ["https://example.com", "/en-US/platform"],
  ])("validates the destination for a registered user: %s", async (callbackUrl, expected) => {
    vi.mocked(auth).mockResolvedValue(createSession());
    await RegisterPage({ ...props, searchParams: Promise.resolve({ callbackUrl }) });
    expect(redirect).toHaveBeenCalledWith(expected);
  });

  it("preserves the final destination across an unauthenticated registration visit", async () => {
    vi.mocked(auth).mockResolvedValue(null);
    const callbackUrl = "http://localhost:3100/login/openjii?returnTo=%2Fdevices";
    await RegisterPage({ ...props, searchParams: Promise.resolve({ callbackUrl }) }).catch(
      () => undefined,
    );
    const registrationUrl = `/en-US/register?callbackUrl=${encodeURIComponent(callbackUrl)}`;
    expect(redirect).toHaveBeenCalledWith(
      `/en-US/login?callbackUrl=${encodeURIComponent(registrationUrl)}`,
    );
  });

  it.each([
    [true, true, "registration email"],
    [true, false, "registration email"],
    [false, true, "registration"],
    [false, false, "registration"],
  ])(
    "without a usable address, registered %s and emailVerified %s gets the %s form",
    async (registered, emailVerified, name) => {
      const user = { registered, email: "0000-0002-1825-0097", emailVerified };
      vi.mocked(auth).mockResolvedValue(createSession({ user }));
      render(await RegisterPage(props));
      expect(screen.getByRole("form", { name })).toBeInTheDocument();
    },
  );

  it.each(["test@example.com", "0000-0002-1825-0097"])(
    "lets an account marked registered without a profile finish registration with %s",
    async (email) => {
      vi.mocked(auth).mockResolvedValue(createSession({ user: { email } }));
      server.mount(contract.users.getUserProfile, {
        status: 404,
        body: { defined: false, code: "NOT_FOUND", status: 404, message: "Not found" },
      });
      render(await RegisterPage(props));
      expect(redirect).not.toHaveBeenCalled();
      expect(screen.getByRole("form", { name: "registration" })).toBeInTheDocument();
    },
  );

  it.each([404, 503])(
    "does not treat a gateway error (%i) as a missing profile",
    async (status) => {
      vi.mocked(auth).mockResolvedValue(createSession());
      server.mount(contract.users.getUserProfile, { status, body: { message: "Unavailable" } });
      await expect(RegisterPage(props)).rejects.toMatchObject({ status });
    },
  );

  it("renders registration form for unregistered authenticated user", async () => {
    const profile = server.mount(contract.users.getUserProfile, {
      body: createUserProfileResponse(),
    });
    const ui = await RegisterPage(props);
    expect(profile.called).toBe(false);
    expect(TermsAndConditionsDialog).toHaveBeenCalledWith({ locale: "en-US", publishedOnly: true });
    render(ui);
    expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: /registration/i })).toBeInTheDocument();
    expect(screen.getByAltText(/registration background/i)).toBeInTheDocument();
  });

  it("shows the same content in the new look once the new site is launched", async () => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValueOnce(true);
    const callbackUrl = "/en-US/platform/experiments/abc-1";
    render(await RegisterPage({ ...props, searchParams: Promise.resolve({ callbackUrl }) }));
    expect(screen.getByText(`after signing in: ${callbackUrl}`)).toBeInTheDocument();
    expect(TermsAndConditionsDialog).toHaveBeenCalledWith({ locale: "en-US", publishedOnly: true });
    expect(screen.getByRole("main", { name: "public look" })).toContainElement(
      screen.getByRole("form", { name: /registration/i }),
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /auth hero/i })).not.toBeInTheDocument();
  });
});
