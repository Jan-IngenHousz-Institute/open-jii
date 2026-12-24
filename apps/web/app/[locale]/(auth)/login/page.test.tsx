import { createSession } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";

import LoginPage from "./page";

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: ({ isAuthPage }: { isAuthPage?: boolean }) => (
    <nav aria-label={isAuthPage ? "main navigation" : "navigation that may wait"} />
  ),
}));
vi.mock("~/components/auth/auth-hero-section", () => ({
  AuthHeroSection: () => <section aria-label="auth hero" />,
}));
vi.mock("~/components/auth/login-form", () => ({
  LoginForm: ({ callbackUrl }: { callbackUrl?: string }) => (
    <form aria-label="login">{callbackUrl && <span>callback:{callbackUrl}</span>}</form>
  ),
}));
vi.mock("~/components/auth/terms-and-conditions-dialog", () => ({
  TermsAndConditionsDialog: () => Promise.resolve({ terms: [] }),
}));
vi.mock("~/components/auth/public-auth-page", () => ({
  PublicAuthPage: ({
    documentNavigation,
    callback,
    children,
  }: {
    documentNavigation: boolean;
    callback: string;
    children: ReactNode;
  }) => (
    <main aria-label={documentNavigation ? "public login for an app" : "public login"}>
      <p>after signing in: {callback}</p>
      {children}
    </main>
  ),
}));
vi.mock("~/components/cms/public-home/load-public-home", () => ({
  isPublicSiteLaunched: vi.fn(() => Promise.resolve(false)),
}));
vi.mock("@repo/ui/components/toaster", () => ({
  Toaster: () => <div data-testid="toaster" />,
}));

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
  });

  const renderPage = async (searchParams = {}) => {
    const ui = await LoginPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve(searchParams),
    });
    return render(ui);
  };

  it("renders navbar, login form, hero section, and background image", async () => {
    await renderPage();
    expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: /login/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /auth hero/i })).toBeInTheDocument();
    expect(screen.getByAltText(/login background/i)).toBeInTheDocument();
    expect(screen.getByTestId("toaster")).toBeInTheDocument();
  });

  it("forwards callbackUrl to the login form", async () => {
    await renderPage({ callbackUrl: "/platform" });
    expect(screen.getByText("callback:/platform")).toBeInTheDocument();
  });

  // 100vh is taller than the visible viewport once mobile browser chrome is up,
  // and a fixed height there is what forced the page to scroll at 390px.
  it("sizes the foreground to the small viewport and keeps mobile gutters", async () => {
    const { container } = await renderPage();

    const viewport = container.querySelector(".relative.z-10");
    expect(viewport?.className).toContain("min-h-[calc(100svh-4rem)]");
    expect(viewport?.className).not.toMatch(/\bh-\[calc\(100vh/);
    expect(viewport?.className).toContain("px-4");
  });

  it("renders with an authenticated session", async () => {
    vi.mocked(auth).mockResolvedValue(createSession());
    await renderPage();
    expect(screen.getByRole("form", { name: /login/i })).toBeInTheDocument();
  });

  describe("once the new site is launched", () => {
    beforeEach(() => vi.mocked(isPublicSiteLaunched).mockResolvedValue(true));

    it("shows the same form in the new look, without today's navbar and text", async () => {
      await renderPage({ callbackUrl: "/platform" });
      const page = screen.getByRole("main", { name: "public login" });
      expect(page).toContainElement(screen.getByRole("form", { name: /login/i }));
      expect(screen.getByText("callback:/platform")).toBeInTheDocument();
      expect(screen.getByTestId("toaster")).toBeInTheDocument();
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /auth hero/i })).not.toBeInTheDocument();
    });

    it.each([
      ["/en-US/platform/experiments/abc-1", "/en-US/platform/experiments/abc-1"],
      ["https://example.com/platform/experiments/abc-1", "/platform"],
    ])("hands on where %s leads, once it is safe", async (callbackUrl, expected) => {
      await renderPage({ callbackUrl });
      expect(screen.getByText(`after signing in: ${expected}`)).toBeInTheDocument();
    });

    it("leaves by a full page load while an app waits for the sign-in", async () => {
      await renderPage({ client_id: "app", ba_param: "client_id", sig: "abc" });
      expect(screen.getByRole("main", { name: "public login for an app" })).toBeInTheDocument();
    });
  });
});
