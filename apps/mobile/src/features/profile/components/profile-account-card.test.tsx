import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import type { Mock } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileAccountCard } from "./profile-account-card";

const push = vi.hoisted(() => vi.fn<(href: unknown) => void>());

vi.mock("expo-router", () => ({ router: { push: (href: unknown) => push(href) } }));
const openWhatsNew = vi.hoisted(() => vi.fn<() => void>());
vi.mock("~/features/release-notes/hooks/use-whats-new", () => ({
  useWhatsNew: () => ({ unreadCount: 2 }),
}));
vi.mock("~/features/release-notes/stores/use-whats-new-sheet-store", () => ({
  useWhatsNewSheetStore: { getState: () => ({ open: openWhatsNew }) },
}));
vi.mock("~/shared/stores/environment-store", () => ({
  getEnvVar: () => "https://app.example.org",
}));
vi.mock("~/shared/ui/AlertDialog", () => ({ showAlert: vi.fn() }));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ mutedForeground: "#777777" }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        "profile:account.section": "Account",
        "profile:account.organizations": "Organizations",
        "profile:account.organizationsSub": "Find an organization and ask to join",
        "profile:account.appSettings": "App settings",
        "profile:account.appSettingsSub": "Theme, units, offline mode",
        "profile:account.helpFeedback": "Help & feedback",
        "profile:openWebProfile": "Open web profile",
        "profile:account.openWebProfileSub": "View your researcher profile online",
      })[key] ?? key,
  }),
}));

const onOpenAppSettings = vi.hoisted(() => vi.fn<() => void>()) as Mock<() => void>;

beforeEach(() => {
  push.mockClear();
  onOpenAppSettings.mockClear();
});

describe("ProfileAccountCard", () => {
  it("leads to the organizations, not to joining an experiment", () => {
    render(<ProfileAccountCard onOpenAppSettings={onOpenAppSettings} />);

    fireEvent.press(screen.getByText("Organizations"));

    expect(push).toHaveBeenCalledWith("/discover?tab=organizations");
  });

  it("opens the release notes and says when some are unread", () => {
    render(<ProfileAccountCard onOpenAppSettings={onOpenAppSettings} />);

    expect(screen.getByText("whatsNew:card.subtitleUnread")).toBeTruthy();
    fireEvent.press(screen.getByText("whatsNew:card.title"));

    expect(openWhatsNew).toHaveBeenCalledTimes(1);
  });

  it("leaves the other account rows alone", () => {
    render(<ProfileAccountCard onOpenAppSettings={onOpenAppSettings} />);

    fireEvent.press(screen.getByText("App settings"));

    expect(onOpenAppSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Help & feedback")).toBeTruthy();
    expect(screen.getByText("Open web profile")).toBeTruthy();
  });
});
