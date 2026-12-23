import { render, screen, userEvent } from "@/test/test-utils";
import type { ReactElement } from "react";
import { getI18n, setI18n } from "react-i18next";
import { afterEach, expect, it, vi } from "vitest";

import common from "@repo/i18n/locales/en-US/common.json";

import RootLayout from "../layout";
import NotFound from "../not-found";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.unmock("@repo/i18n/server");

const client = getI18n();

afterEach(() => {
  setI18n(client);
  vi.unstubAllGlobals();
});

it.each([false, true])(
  "translates consent on a direct root 404 (launched %s)",
  async (launched) => {
    window.history.replaceState(null, "", "/en-US/no-such-page");
    document.cookie = "jii_cookie_consent=; max-age=0; path=/";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(launched)));
    const user = userEvent.setup();
    const page = await NotFound();
    // A fresh browser does not share the server's i18next instance.
    setI18n(client);
    // Mount the real body contents without replacing jsdom's shared document.
    const html: ReactElement<{ children: ReactElement<{ children: ReactElement }> }> = RootLayout({
      children: page,
    });
    render(html.props.children.props.children);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      common.errors.notFoundTitle,
    );
    if (launched) {
      await screen.findByRole("button", { name: common.common.switchToDarkMode });
    }

    const copy = common.cookieBanner;
    expect(screen.getByText(copy.intro.trim(), { exact: false })).toBeVisible();
    expect(screen.getByRole("link", { name: copy.cookiePolicy })).toBeVisible();
    expect(screen.getByRole("button", { name: copy.rejectAll })).toBeVisible();
    expect(screen.getByRole("button", { name: copy.acceptAll })).toBeVisible();
    await user.click(screen.getByRole("button", { name: copy.managePreferences }));
    expect(screen.getByRole("dialog", { name: copy.dialogTitle })).toBeVisible();
    expect(screen.getByRole("switch", { name: copy.analyticsTitle })).toBeVisible();
    expect(screen.getByRole("button", { name: copy.saveClose })).toBeVisible();
    expect(document.body).not.toHaveTextContent("cookieBanner.");
  },
);
