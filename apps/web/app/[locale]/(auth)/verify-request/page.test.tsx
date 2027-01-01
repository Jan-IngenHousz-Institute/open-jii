import { render, screen } from "@/test/test-utils";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";

import VerifyRequestPage from "./page";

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

describe("VerifyRequestPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
  });

  it("redirects to home when no provider param", async () => {
    await VerifyRequestPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve({}),
    });
    expect(redirect).toHaveBeenCalledWith("/en-US/");
  });

  it("renders verify-request content when provider is present", async () => {
    const ui = await VerifyRequestPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve({ provider: "email" }),
    });
    render(ui);
    expect(screen.getByText("auth.verifyRequest")).toBeInTheDocument();
    expect(screen.getByText("auth.verifyRequestDetails")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
  });

  it("shows the same content in the new look once the new site is launched", async () => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValueOnce(true);
    render(
      await VerifyRequestPage({
        params: Promise.resolve({ locale: "en-US" }),
        searchParams: Promise.resolve({ provider: "email" }),
      }),
    );
    expect(screen.getByRole("main", { name: "public look" })).toContainElement(
      screen.getByRole("heading", { level: 1, name: "auth.verifyRequest" }),
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /auth hero/i })).not.toBeInTheDocument();
  });
});
