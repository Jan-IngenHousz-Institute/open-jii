import { act, render, screen } from "@/test/test-utils";
import { ReadonlyURLSearchParams, usePathname, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { I18nextProvider } from "react-i18next";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageSwitcher } from "~/components/language-switcher";
import { hasOAuthRequestInUrl, isOAuthRequestDocument } from "~/lib/oauth-request-url";
import { loadPostHog } from "~/lib/posthog-client";
import { PostHogProvider } from "~/providers/PostHogProvider";

import { useTranslation } from "@repo/i18n";
import { createInstance } from "@repo/i18n/client";
import common from "@repo/i18n/locales/de-DE/common.json";

vi.unmock("~/providers/posthog-context");
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.mock("posthog-js", () => ({
  default: {
    __loaded: false,
    init: vi.fn(),
    capture: vi.fn(),
    captureLog: vi.fn(),
    startSessionRecording: vi.fn(),
    isFeatureEnabled: () => true,
    onFeatureFlags: (ready: () => void) => {
      ready();
      return () => undefined;
    },
  },
}));
vi.mock(import("~/lib/oauth-request-url"), async (original) => ({
  ...(await original()),
  isOAuthRequestDocument: vi.fn(),
}));
vi.mock("~/lib/posthog-client", () => ({ loadPostHog: vi.fn() }));
vi.mock("~/env", () => ({
  env: {
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test_public",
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

beforeEach(() => {
  vi.mocked(loadPostHog).mockResolvedValue(posthog);
});

function navigate(href: string) {
  window.history.replaceState(null, "", href);
  vi.mocked(isOAuthRequestDocument).mockReturnValue(
    hasOAuthRequestInUrl(new URL(window.location.href)),
  );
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
  it.each(requestPages)("keeps the document locale without starting analytics on %s", (href) => {
    navigate(href);
    render(<AuthPage />);

    expect(screen.getByText(common.auth.continueWithEmail)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Switch language" })).toBeNull();
    expect(loadPostHog).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(posthog.captureLog).not.toHaveBeenCalled();
    expect(posthog.startSessionRecording).not.toHaveBeenCalled();
  });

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

  it("keeps analytics off for the lifetime of a document opened with an app request", () => {
    navigate(requestPages[1]);
    const { rerender } = render(<AuthPage />);

    act(() => {
      navigate("/de-DE/login");
      rerender(<AuthPage />);
    });

    expect(screen.queryByRole("button", { name: "Switch language" })).toBeNull();
    expect(loadPostHog).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
  });
});
