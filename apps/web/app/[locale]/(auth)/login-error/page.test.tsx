import { render, screen } from "@/test/test-utils";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";

import LoginErrorPage from "./page";

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: ({ isAuthPage }: { isAuthPage?: boolean }) => (
    <nav aria-label={isAuthPage ? "main navigation" : "navigation that may wait"} />
  ),
}));
vi.mock("~/components/auth/auth-hero-section", () => ({
  AuthHeroSection: () => <section aria-label="auth hero" />,
}));
vi.mock("~/components/auth/public-auth-page", () => ({
  PublicAuthPage: ({ children }: { children: ReactNode }) => (
    <main aria-label="public look">{children}</main>
  ),
}));
vi.mock("~/components/cms/public-home/load-public-home", () => ({
  isPublicSiteLaunched: vi.fn(() => Promise.resolve(false)),
}));
vi.mock("~/components/auth/error-content", () => ({
  ErrorContent: ({ error }: { error?: string }) => (
    <section aria-label="error content">{error}</section>
  ),
}));

describe("LoginErrorPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
  });

  const renderPage = async (searchParams: Record<string, string> = { error: "OAuthError" }) => {
    const ui = await LoginErrorPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve(searchParams),
    });
    return render(ui);
  };

  it("calls notFound when no error param is present", async () => {
    await LoginErrorPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve({}),
    });
    expect(notFound).toHaveBeenCalled();
  });

  it("renders error content when error param is present", async () => {
    await renderPage({ error: "AccessDenied" });
    expect(screen.getByRole("region", { name: /error content/i })).toHaveTextContent(
      "AccessDenied",
    );
    expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
    expect(screen.getByAltText(/error background/i)).toBeInTheDocument();
  });

  it("renders when error param is an empty string", async () => {
    await renderPage({ error: "" });
    expect(screen.getByRole("region", { name: /error content/i })).toBeInTheDocument();
  });

  it("shows the same content in the new look once the new site is launched", async () => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValueOnce(true);
    await renderPage({ error: "AccessDenied" });
    expect(screen.getByRole("main", { name: "public look" })).toContainElement(
      screen.getByRole("region", { name: /error content/i }),
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /auth hero/i })).not.toBeInTheDocument();
  });
});
