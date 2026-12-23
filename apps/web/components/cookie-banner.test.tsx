import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import posthog from "posthog-js";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { setAnalyticsConsent } from "~/lib/cookie-consent";

import type { CookieBanner as CookieBannerComponent } from "./cookie-banner";

let mockConsentStatus = "pending";
vi.mock("~/lib/cookie-consent", () => ({
  getConsentStatus: () => mockConsentStatus,
  subscribeToConsentStatus: (listener: () => void) => {
    window.addEventListener("jii-cookie-consent-change", listener);
    return () => window.removeEventListener("jii-cookie-consent-change", listener);
  },
  setAnalyticsConsent: vi.fn((_posthog: unknown, s: string) => {
    mockConsentStatus = s;
    window.dispatchEvent(new Event("jii-cookie-consent-change"));
  }),
}));

describe("CookieBanner", () => {
  let CookieBanner: typeof CookieBannerComponent;

  beforeEach(async () => {
    vi.resetModules();
    ({ CookieBanner } = await import("./cookie-banner"));
    vi.clearAllMocks();
    mockConsentStatus = "pending";
  });

  const consent = "/en-US/oauth/consent?sig=example&ba_param=exp";
  it.each([
    consent,
    "/en-US/login?sig=example&ba_param=exp",
    `/en-US/register?${new URLSearchParams({ callbackUrl: consent })}`,
  ])("does not ask for or record a cookie choice on %s", (href) => {
    window.history.replaceState(null, "", href);
    const cookies = document.cookie;
    render(<CookieBanner />);

    expect(screen.queryByRole("button", { name: /cookieBanner.acceptAll/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /cookieBanner.rejectAll/i })).toBeNull();
    expect(setAnalyticsConsent).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookies);
  });

  it.each(["/en-US/oauth/consent", "/en-US/login", "/en-US/register"])(
    "asks for a cookie choice on %s without an app request",
    (href) => {
      window.history.replaceState(null, "", href);
      render(<CookieBanner />);
      expect(screen.getByText("cookieBanner.intro", { exact: false })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /cookieBanner.acceptAll/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /cookieBanner.rejectAll/i })).toBeInTheDocument();
    },
  );

  it("hides the banner when already consented", () => {
    mockConsentStatus = "accepted";
    render(<CookieBanner />);
    expect(screen.queryByText("cookieBanner.intro", { exact: false })).not.toBeInTheDocument();
  });

  it("persists consent on accept", async () => {
    const user = userEvent.setup();
    render(<CookieBanner />);
    await user.click(screen.getByRole("button", { name: /cookieBanner.acceptAll/i }));
    expect(setAnalyticsConsent).toHaveBeenCalledWith(posthog, "accepted");
    expect(screen.queryByText("cookieBanner.intro", { exact: false })).not.toBeInTheDocument();
  });

  it.each(["rejectAll", "acceptAll", "saveClose"])(
    "dismisses a blocked %s choice only for this visit",
    async (action) => {
      const user = userEvent.setup();
      vi.mocked(setAnalyticsConsent).mockReturnValueOnce(undefined);
      const { unmount } = render(<CookieBanner />);
      if (action === "saveClose")
        await user.click(screen.getByRole("button", { name: "cookieBanner.managePreferences" }));
      await user.click(screen.getByRole("button", { name: "cookieBanner." + action }));
      expect(screen.queryByText("cookieBanner.intro", { exact: false })).toBeNull();
      unmount();
      render(<CookieBanner />);
      expect(screen.getByRole("button", { name: "cookieBanner.rejectAll" })).toBeInTheDocument();
    },
  );

  it("persists rejection on reject", async () => {
    const user = userEvent.setup();
    render(<CookieBanner />);
    await user.click(screen.getByRole("button", { name: /cookieBanner.rejectAll/i }));
    expect(setAnalyticsConsent).toHaveBeenCalledWith(posthog, "rejected");
  });

  it("opens preferences dialog and saves analytics choice", async () => {
    const user = userEvent.setup();
    render(<CookieBanner />);
    await user.click(screen.getByRole("button", { name: /cookieBanner.managePreferences/i }));
    await waitFor(() => expect(screen.getByText("cookieBanner.dialogTitle")).toBeInTheDocument());

    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: /cookieBanner.saveClose/i }));
    expect(setAnalyticsConsent).toHaveBeenCalledWith(posthog, "accepted");
  });

  it("saves rejection when analytics left disabled in preferences", async () => {
    const user = userEvent.setup();
    render(<CookieBanner />);
    await user.click(screen.getByRole("button", { name: /cookieBanner.managePreferences/i }));
    await waitFor(() => expect(screen.getByText("cookieBanner.dialogTitle")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /cookieBanner.saveClose/i }));
    expect(setAnalyticsConsent).toHaveBeenCalledWith(posthog, "rejected");
  });
});
