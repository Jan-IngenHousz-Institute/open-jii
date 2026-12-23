import { render, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { createInstance, I18nextProvider } from "@repo/i18n/client";
import german from "@repo/i18n/locales/de-DE/common.json";
import english from "@repo/i18n/locales/en-US/common.json";

import { MaintenancePage } from "./maintenance-page";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

describe("the words of the public pages", () => {
  it.each(["registration", "cookieSettings", "cookieBanner"] as const)(
    "are all in German too: %s",
    (section) => {
      const words: Record<string, string | null> = german[section];
      const missing = Object.keys(english[section]).filter((key) => !words[key]);
      // No page shows this one.
      expect(missing.filter((key) => key !== "emailAlreadyTaken")).toEqual([]);
    },
  );

  it.each([
    ["de-DE", "Wir sind bald zurück", /Wartungsarbeiten/],
    ["en-US", "We'll be back soon", /performing maintenance/],
  ])("tell in %s that the site is down", (lng, title, text) => {
    const i18n = createInstance();
    void i18n.init({
      lng,
      resources: { "de-DE": { common: german }, "en-US": { common: english } },
      defaultNS: "common",
      initAsync: false,
    });
    render(
      <I18nextProvider i18n={i18n}>
        <MaintenancePage launched />
      </I18nextProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("are English where no language is known", () => {
    render(<MaintenancePage launched standalone />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("We'll be back soon");
  });
});
