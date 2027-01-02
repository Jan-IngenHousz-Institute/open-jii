import { render, screen } from "@/test/test-utils";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { use } from "react";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";
import { env } from "~/env";

import initTranslations from "@repo/i18n/server";

import { AlertsBar } from "../../components/alerts-bar";
import Layout from "../[locale]/layout";

vi.mock("~/components/cms/contentful/ctf-preview-provider", () => ({
  ContentfulPreviewProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/translations-provider", () => ({
  TranslationsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("~/components/cms/public-home/load-public-home", () => ({
  isPublicSiteLaunched: vi.fn(() => Promise.resolve(false)),
}));

vi.mock("../../hooks/usePostHogAuth", () => ({
  PostHogIdentifier: () => null,
}));

vi.mock("../../providers/QueryProvider", () => ({
  QueryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../../components/alerts-bar", () => ({
  AlertsBar: vi.fn(() => null),
}));

async function renderToString(ui: ReactNode) {
  const stream = await renderToReadableStream(ui);
  await stream.allReady;
  return new Response(stream).text();
}

describe("LocaleLayout", () => {
  it.each(["en-US", "de-DE"])(
    "renders %s without reading the request, so its pages can be cached",
    async (locale) => {
      const ui = await Layout({
        children: <div>Content</div>,
        params: Promise.resolve({ locale }),
      });
      render(ui);

      expect(screen.getByText("Content")).toBeInTheDocument();
      expect(headers).not.toHaveBeenCalled();
      expect(cookies).not.toHaveBeenCalled();
    },
  );

  it("shows the page while the alerts are still on their way", async () => {
    const pending = new Promise<never>(() => undefined);
    vi.mocked(AlertsBar).mockImplementation(() => use(pending));
    const ui = await Layout({
      children: <div>Content</div>,
      params: Promise.resolve({ locale: "en-US" }),
    });
    render(ui);
    expect(screen.getByText("Content")).toBeVisible();
    vi.mocked(AlertsBar).mockReset();
  });

  it.each([
    ["before the launch, no", false],
    ["after the launch, a", true],
  ])("%s link to the documentation carries light or dark", async (_name, launched) => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValue(launched);
    const ui = await Layout({ children: null, params: Promise.resolve({ locale: "en-US" }) });
    const page = await renderToString(ui);
    expect(page.includes(new URL(env.NEXT_PUBLIC_DOCS_URL).origin)).toBe(launched);
  });

  it("inlines only the namespace every page shows", async () => {
    await Layout({
      children: <div />,
      params: Promise.resolve({ locale: "en-US" }),
    });

    expect(initTranslations).toHaveBeenCalledWith({ locale: "en-US", namespaces: ["common"] });
  });

  it("answers an unknown locale with not found", async () => {
    await Layout({
      children: <div />,
      params: Promise.resolve({ locale: "fr-FR" }),
    }).catch(() => undefined);

    expect(notFound).toHaveBeenCalled();
  });
});
