import { PublicNavbar } from "@/components/navigation/public-navbar";
import { createSession } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { notFound, redirect } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { TermsAndConditionsDialog } from "~/components/auth/terms-and-conditions-dialog";

import RegisterPage from "./page";

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: vi.fn(() => <nav aria-label="main navigation" />),
}));
vi.mock("~/components/auth/auth-hero-section", () => ({
  AuthHeroSection: () => <section aria-label="auth hero" />,
}));
vi.mock("~/components/auth/registration-form", () => ({
  RegistrationForm: () => <form aria-label="registration" />,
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
    vi.mocked(auth).mockResolvedValue(createSession({ user: { registered: false } }));
  });

  it("renders not found for an unknown locale before reading the session or asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      RegisterPage({ ...props, params: Promise.resolve({ locale: "api" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(auth).not.toHaveBeenCalled();
    expect(TermsAndConditionsDialog).not.toHaveBeenCalled();
    expect(PublicNavbar).not.toHaveBeenCalled();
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

  it("renders registration form for unregistered authenticated user", async () => {
    const ui = await RegisterPage(props);
    render(ui);
    expect(screen.getByRole("navigation", { name: /main/i })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: /registration/i })).toBeInTheDocument();
    expect(screen.getByAltText(/registration background/i)).toBeInTheDocument();
  });
});
