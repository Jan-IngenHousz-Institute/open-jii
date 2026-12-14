import { setupAnalytics } from "@/test/analytics";
import { render, screen, userEvent } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { toast } from "@repo/ui/hooks/use-toast";

import CookieSettingsPage from "./page";

const client = setupAnalytics();

describe("CookieSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders page title and cookie cards", () => {
    render(<CookieSettingsPage />);
    expect(screen.getByText("cookieSettings.title")).toBeInTheDocument();
    expect(screen.getByText("cookieSettings.essentialTitle")).toBeInTheDocument();
    expect(screen.getByText("cookieSettings.analyticsTitle")).toBeInTheDocument();
  });

  it("says what feature checks send to PostHog under the essential cookies", () => {
    render(<CookieSettingsPage />);
    expect(screen.getByText("cookieSettings.essentialFeatureChecksText")).toBeInTheDocument();
  });

  it("shows enabled status when consent is accepted", () => {
    client.choose(true);
    render(<CookieSettingsPage />);
    expect(screen.getByText("cookieSettings.statusEnabled")).toBeInTheDocument();
    expect(screen.getByText("cookieSettings.disableAnalytics")).toBeInTheDocument();
  });

  it("shows disabled status when consent is rejected", () => {
    client.choose(false);
    render(<CookieSettingsPage />);
    expect(screen.getByText("cookieSettings.statusDisabled")).toBeInTheDocument();
    expect(screen.getByText("cookieSettings.enableAnalytics")).toBeInTheDocument();
  });

  it("enables analytics when toggling from rejected", async () => {
    const user = userEvent.setup();
    client.choose(false);
    render(<CookieSettingsPage />);

    await user.click(screen.getByText("cookieSettings.enableAnalytics"));

    expect(client.consent).toBe("accepted");
    expect(toast).toHaveBeenCalledWith({ description: "cookieSettings.analyticsEnabledToast" });
  });

  it("disables analytics when toggling from accepted", async () => {
    const user = userEvent.setup();
    client.choose(true);
    render(<CookieSettingsPage />);

    await user.click(screen.getByText("cookieSettings.disableAnalytics"));

    expect(client.consent).toBe("declined");
    expect(toast).toHaveBeenCalledWith({ description: "cookieSettings.analyticsDisabledToast" });
  });
});
