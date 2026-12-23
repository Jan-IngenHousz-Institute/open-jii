import { createSession } from "@/test/factories";
import { droughtPath } from "@/test/public-home-fixtures";
import { render, screen } from "@/test/test-utils";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";

import { loadNamespaceBundles } from "@repo/i18n/server";

import AppLayout from "./layout";

const { mockSidebarWrapper } = vi.hoisted(() => ({ mockSidebarWrapper: vi.fn() }));

vi.mock("@/components/navigation/navigation-sidebar-wrapper/navigation-sidebar-wrapper", () => ({
  NavigationSidebarWrapper: (props: unknown) => {
    mockSidebarWrapper(props);
    return <aside aria-label="sidebar">Sidebar</aside>;
  },
}));

vi.mock("@/components/navigation/site-header/site-header", () => ({
  SiteHeader: () => <header aria-label="site-header">Site header</header>,
}));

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
  });

  it("renders children inside the layout when authenticated", async () => {
    render(await AppLayout(defaultProps));

    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Site header")).toBeInTheDocument();
  });

  it("ships the platform's texts without those of the public pages", async () => {
    await AppLayout(defaultProps);
    const [, shipped] = vi.mocked(loadNamespaceBundles).mock.calls[0];
    expect(shipped).toEqual(expect.arrayContaining(["navigation", "experiments", "newsletter"]));
    expect(shipped).not.toContain("publicSite");
    expect(shipped).not.toContain("publicNavigation");
  });

  it("passes the session user to the sidebar for the footer account menu", async () => {
    render(await AppLayout(defaultProps));

    expect(mockSidebarWrapper).toHaveBeenCalledWith(
      expect.objectContaining({
        user: { id: "user-1", email: "test@example.com" },
      }),
    );
  });

  it.each([
    ["login", null],
    ["register", createSession({ user: { registered: false } })],
  ] as const)("keeps a featured dashboard through the %s redirect", async (step, session) => {
    const path = `/en-US${droughtPath}`;
    vi.mocked(headers).mockResolvedValueOnce(new Headers({ "x-current-path": path }));
    vi.mocked(auth).mockResolvedValue(session);
    mockRedirect.mockImplementationOnce(() => {
      throw new Error("NEXT_REDIRECT");
    });
    await expect(AppLayout(defaultProps)).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      `/en-US/${step}?callbackUrl=${encodeURIComponent(path)}`,
    );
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
