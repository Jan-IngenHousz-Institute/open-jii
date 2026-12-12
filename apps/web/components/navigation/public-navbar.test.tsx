import { browserHandlesLinkClick, renderWithLinkRouter } from "@/test/next-link-navigation";
import { render, screen } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import { PublicNavbar } from "./public-navbar";

vi.mock("@/components/language-switcher", () => ({ LanguageSwitcher: () => null }));

const published = vi.fn();
const preview = vi.fn();
const result = {
  footerCollection: {
    items: [
      {
        navigationButtonsCollection: {
          items: [
            { sys: { id: "guides" }, label: "Guides", url: "https://docs.openjii.org/" },
            null,
            { sys: { id: "invalid" }, label: "Unsafe", url: "javascript:alert(1)" },
            { sys: { id: "blog" }, label: "News", url: "/blog" },
          ],
        },
      },
    ],
  },
};

beforeEach(() => {
  published.mockReset().mockResolvedValue(result);
  preview.mockReset().mockResolvedValue(result);
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicNavigation: published },
    previewClient: { publicNavigation: preview },
  } as never);
});

describe("CMS public navigation", () => {
  it("renders published links and ignores unresolved or unsafe destinations", async () => {
    render(await PublicNavbar({ locale: "en-US" }));
    expect(screen.getByRole("link", { name: "Guides" })).toHaveAttribute(
      "href",
      "https://docs.openjii.org/",
    );
    expect(screen.getByRole("link", { name: "News" })).toHaveAttribute("href", "/en-US/blog");
    expect(screen.queryByText("Unsafe")).not.toBeInTheDocument();
    expect(published).toHaveBeenCalledWith({ locale: "en-US", preview: false });
    expect(preview).not.toHaveBeenCalled();
  });

  it.each([
    { searchParams: {}, documentNavigation: false },
    { searchParams: { sig: "fixture", ba_param: ["exp"] }, documentNavigation: true },
    {
      searchParams: { callbackUrl: "/en-US/oauth/consent?sig=fixture&ba_param=exp" },
      documentNavigation: true,
    },
  ])(
    "uses document navigation only for an app request",
    async ({ searchParams, documentNavigation }) => {
      const { push } = renderWithLinkRouter(await PublicNavbar({ locale: "en-US", searchParams }));
      const destination = screen.getByRole("link", { name: "News" });
      expect(destination).toHaveAttribute("href", "/en-US/blog");
      expect(browserHandlesLinkClick(destination)).toBe(documentNavigation);
      if (documentNavigation) expect(push).not.toHaveBeenCalled();
      else expect(push).toHaveBeenCalledWith("/en-US/blog", "/en-US/blog", expect.anything());
    },
  );

  it("fetches unpublished navigation through the preview client", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    await PublicNavbar({ locale: "de-DE" });
    expect(preview).toHaveBeenCalledWith({ locale: "de-DE", preview: true });
    expect(published).not.toHaveBeenCalled();
  });

  it("keeps essential routes reachable when the CMS fails", async () => {
    published.mockRejectedValue(new Error("unavailable"));
    render(await PublicNavbar({ locale: "en-US" }));
    expect(screen.getByRole("link", { name: "navigation.home" })).toHaveAttribute("href", "/en-US");
    expect(screen.getByRole("link", { name: "navigation.platform" })).toHaveAttribute(
      "href",
      "/en-US/platform",
    );
  });

  it.each([
    [null, null],
    [{ sys: { id: "invalid" }, label: "Unsafe", url: "javascript:alert(1)" }],
  ])("falls back when a configured list has no usable links: %j", async (...items) => {
    published.mockResolvedValue({
      footerCollection: { items: [{ navigationButtonsCollection: { items } }] },
    });
    render(await PublicNavbar({ locale: "en-US" }));
    expect(screen.getByRole("link", { name: "navigation.home" })).toHaveAttribute("href", "/en-US");
    expect(screen.getByRole("link", { name: "navigation.platform" })).toHaveAttribute(
      "href",
      "/en-US/platform",
    );
  });

  it("uses CMS translations and skips duplicate entry references", async () => {
    const home = { sys: { id: "home" }, label: "Startseite", url: "/" };
    published.mockResolvedValue({
      footerCollection: { items: [{ navigationButtonsCollection: { items: [home, home] } }] },
    });
    render(await PublicNavbar({ locale: "de-DE" }));
    expect(screen.getAllByRole("link", { name: "Startseite" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Startseite" })).toHaveAttribute("href", "/de-DE");
    expect(published).toHaveBeenCalledWith({ locale: "de-DE", preview: false });
  });

  it("honors an empty published list", async () => {
    published.mockResolvedValue({
      footerCollection: { items: [{ navigationButtonsCollection: { items: [] } }] },
    });
    render(await PublicNavbar({ locale: "en-US" }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
