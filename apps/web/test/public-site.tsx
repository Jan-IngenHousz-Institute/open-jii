import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

import { createInstance, I18nextProvider } from "@repo/i18n/client";
import navigation from "@repo/i18n/locales/en-US/navigation.json";
import publicMetrics from "@repo/i18n/locales/en-US/publicMetrics.json";
import publicNavigation from "@repo/i18n/locales/en-US/publicNavigation.json";
import publicSite from "@repo/i18n/locales/en-US/publicSite.json";

import { render } from "./test-utils";

// For test files that unmock `@repo/i18n` and `@repo/i18n/client`: the public pages are mostly
// sentences with numbers in them, so their tests read the real English text.

const i18n = createInstance();
void i18n.init({
  lng: "en-US",
  resources: { "en-US": { navigation, publicMetrics, publicNavigation, publicSite } },
  defaultNS: "publicSite",
  interpolation: { escapeValue: false },
  initAsync: false,
});

const inEnglish = (element: ReactElement) => (
  <I18nextProvider i18n={i18n}>{element}</I18nextProvider>
);

export const renderPublic = (element: ReactElement) => render(inEnglish(element));

/** What a reader without scripts gets: the server's markup, before anything runs. */
export function serverMarkup(element: ReactElement) {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(inEnglish(element));
  return container;
}

/** Answers yes to the media queries that hold one of these fragments, and no to all others. */
export function matchMediaQueries(...fragments: string[]) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: fragments.some((fragment) => query.includes(fragment)),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}
