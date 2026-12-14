import { posthog } from "@/test/analytics";
import { act, render, screen } from "@/test/test-utils";
import { ReadonlyURLSearchParams, usePathname, useSearchParams } from "next/navigation";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageSwitcher as LanguageSwitcherComponent } from "~/components/language-switcher";
import type { PostHogProvider as PostHogProviderComponent } from "~/providers/PostHogProvider";

import { useTranslation } from "@repo/i18n";
import { createInstance } from "@repo/i18n/client";
import common from "@repo/i18n/locales/de-DE/common.json";

vi.unmock("~/providers/posthog-context");
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.mock("~/env", () => ({
  env: {
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test_public",
    NEXT_PUBLIC_ENVIRONMENT: "local",
    NEXT_PUBLIC_POSTHOG_HOST: "https://posthog.example",
  },
}));

const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: "de-DE",
    resources: { "de-DE": { common } },
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
});

let PostHogProvider: typeof PostHogProviderComponent;
let LanguageSwitcher: typeof LanguageSwitcherComponent;

beforeEach(async () => {
  vi.resetModules();
  ({ PostHogProvider } = await import("~/providers/PostHogProvider"));
  ({ LanguageSwitcher } = await import("~/components/language-switcher"));
  vi.mocked(posthog.isFeatureEnabled).mockReturnValue(true);
  vi.mocked(posthog.onFeatureFlags).mockImplementation((ready) => {
    ready();
    return () => undefined;
  });
});

afterEach(() => {
  vi.mocked(posthog.isFeatureEnabled).mockReset();
  vi.mocked(posthog.onFeatureFlags).mockReset();
});

function navigate(href: string) {
  window.history.replaceState(null, "", href);
  vi.mocked(usePathname).mockReturnValue(window.location.pathname);
  vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams(window.location.search));
}

function AuthPage() {
  return (
    <I18nextProvider i18n={i18n}>
      <PostHogProvider>
        <LanguageSwitcher locale="de-DE" />
        <AuthCopy />
      </PostHogProvider>
    </I18nextProvider>
  );
}

function AuthCopy() {
  const { t } = useTranslation();
  return <p>{t("auth.continueWithEmail")}</p>;
}

const consent = "/de-DE/oauth/consent?sig=example&ba_param=exp";
const requestPages = [
  consent,
  "/de-DE/login?sig=example&ba_param=exp",
  `/de-DE/register?${new URLSearchParams({ callbackUrl: consent })}`,
];

describe("PostHog on authentication routes", () => {
  it.each(requestPages)(
    "keeps the document locale without starting analytics on %s",
    async (href) => {
      navigate(href);
      render(<AuthPage />);
      await act(() => vi.dynamicImportSettled());

      expect(screen.getByText(common.auth.continueWithEmail)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Switch language" })).toBeNull();
      expect(posthog.init).not.toHaveBeenCalled();
      expect(posthog.capture).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/de-DE/oauth/consent",
    "/de-DE/login",
    "/de-DE/login?callbackUrl=%23saved",
    "/de-DE/register",
    "/de-DE/about",
  ])("starts PostHog and exposes feature flags on %s without an app request", async (href) => {
    navigate(href);
    render(<AuthPage />);
    expect(await screen.findByRole("button", { name: "Switch language" })).toBeVisible();
    expect(posthog.init).toHaveBeenCalledExactlyOnceWith(
      "phc_test_public",
      expect.objectContaining({ cookieless_mode: "on_reject", api_host: "/ingest" }),
    );
  });

  it("keeps analytics off for the lifetime of a document opened with an app request", async () => {
    navigate(requestPages[1]);
    const { unmount } = render(<AuthPage />);
    unmount();

    navigate("/de-DE/login");
    render(<AuthPage />);
    await act(() => vi.dynamicImportSettled());

    expect(screen.queryByRole("button", { name: "Switch language" })).toBeNull();
    expect(posthog.init).not.toHaveBeenCalled();
  });
});

it("captures a committed Next route only once", async () => {
  navigate("/en-US/about");
  const view = render(<AuthPage />);
  await act(() => vi.dynamicImportSettled());
  navigate("/en-US/platform/experiments");
  view.rerender(<AuthPage />);
  view.rerender(<AuthPage />);
  expect(posthog.capture).toHaveBeenCalledExactlyOnceWith("$pageview");
});

it("reports a locale failure mounted in the same commit as the provider", async () => {
  navigate("/en-US/about");
  const { default: LocaleError } = await import("~/app/[locale]/error");
  const error = Object.assign(new Error("first render"), { digest: "hydration" });
  document.cookie = "openjii_analytics_consent_local=1; Path=/";
  try {
    render(
      <PostHogProvider>
        <LocaleError error={error} />
      </PostHogProvider>,
    );
    await act(() => vi.dynamicImportSettled());
    expect(posthog.init).toHaveBeenCalledOnce();
    expect(posthog.captureException).toHaveBeenCalledExactlyOnceWith(error, {
      boundary: "locale",
      digest: "hydration",
    });
  } finally {
    document.cookie = "openjii_analytics_consent_local=; Max-Age=0; Path=/";
  }
});
