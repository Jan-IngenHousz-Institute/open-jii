import { createSession, createUseSessionResult } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { isFeatureFlagEnabledForSession } from "~/lib/posthog-server";

import { FEATURE_FLAGS } from "@repo/analytics";
import { useSession } from "@repo/auth/client";

import AppLayout from "./layout";

const { mockSidebarWrapper } = vi.hoisted(() => ({ mockSidebarWrapper: vi.fn() }));

vi.mock("@/components/navigation/navigation-sidebar-wrapper/navigation-sidebar-wrapper", () => ({
  NavigationSidebarWrapper: (props: unknown) => {
    mockSidebarWrapper(props);
    return <aside aria-label="sidebar">Sidebar</aside>;
  },
}));

vi.mock("@/components/navigation/site-header/site-header", () => ({
  SiteHeader: ({ assistantButton }: { assistantButton?: ReactNode }) => (
    <header aria-label="site-header">Site header {assistantButton}</header>
  ),
}));

vi.mock("~/lib/posthog-server", () => ({ isFeatureFlagEnabledForSession: vi.fn() }));

vi.mock("@/components/whats-new/whats-new-sheet", () => ({
  WhatsNewSheet: () => null,
}));

describe("AppLayout", () => {
  const defaultProps = {
    children: <div>Page content</div>,
    params: Promise.resolve({ locale: "en-US" }),
  };

  const mockRedirect = vi.mocked(redirect);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(createSession());
    vi.mocked(isFeatureFlagEnabledForSession).mockResolvedValue(false);
  });

  it("renders children inside the layout when authenticated", async () => {
    render(await AppLayout(defaultProps));

    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Site header")).toBeInTheDocument();
  });

  it("passes the session user to the sidebar for the footer account menu", async () => {
    render(await AppLayout(defaultProps));

    expect(mockSidebarWrapper).toHaveBeenCalledWith(
      expect.objectContaining({
        user: { id: "user-1", email: "test@example.com" },
      }),
    );
  });

  it.each([true, false])("offers the assistant only with its flag (%s)", async (isEnabled) => {
    vi.mocked(isFeatureFlagEnabledForSession).mockImplementation((flag) =>
      Promise.resolve(flag === FEATURE_FLAGS.RESEARCH_ASSISTANT && isEnabled),
    );
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));

    render(await AppLayout(defaultProps));

    expect(screen.queryAllByRole("button", { name: "title" })).toHaveLength(isEnabled ? 1 : 0);
  });

  it("redirects to login when there is no session", async () => {
    vi.mocked(auth).mockResolvedValue(null);
    mockRedirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(AppLayout(defaultProps)).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith("/en-US/login?callbackUrl=%2Fplatform%2Fexperiments");
  });

  it("redirects to registration when user is not registered", async () => {
    vi.mocked(auth).mockResolvedValue(
      createSession({
        user: {
          id: "1",
          name: "New",
          email: "a@b.com",
          registered: false,
        },
      }),
    );
    mockRedirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(AppLayout(defaultProps)).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      "/en-US/register?callbackUrl=%2Fplatform%2Fexperiments",
    );
  });
});
