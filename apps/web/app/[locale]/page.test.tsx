import { render, screen } from "@/test/test-utils";
import { notFound } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";

import Home, { generateMetadata } from "./page";

const { mockPageHome } = vi.hoisted(() => ({
  mockPageHome: vi.fn(),
}));
vi.mock("~/lib/contentful", () => ({
  buildTimeLocaleParams: () => Promise.resolve([]),
  getContentfulClients: () =>
    Promise.resolve({
      client: { pageHome: mockPageHome },
      previewClient: { pageHome: mockPageHome },
    }),
}));

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: () => <nav aria-label="main navigation">navbar</nav>,
}));

vi.mock("~/components/cms/home/hero", () => ({
  HomeHero: () => <section aria-label="hero" />,
}));
vi.mock("~/components/cms/home/mission", () => ({
  HomeAboutMission: () => <section aria-label="mission" />,
}));
vi.mock("~/components/cms/home/key-features", () => ({
  HomeKeyFeatures: () => <section aria-label="features" />,
}));
vi.mock("~/components/cms/home/partners", () => ({
  HomePartners: () => <section aria-label="partners" />,
}));
vi.mock("~/components/cms/footer", () => ({
  HomeFooter: () => <footer aria-label="footer" />,
}));

const contentfulData = {
  pageHomeHeroCollection: { items: [{ title: "Hero" }] },
  pageHomeMissionCollection: { items: [{ title: "Mission" }] },
  pageHomeFeaturesCollection: { items: [{ title: "Features" }] },
  pageHomePartnersCollection: { items: [{ title: "Partners" }] },
  footerCollection: { items: [{ title: "Footer" }] },
  landingMetadataCollection: { items: [{ title: "Page Title", description: "Page desc" }] },
};

const defaultProps = { params: Promise.resolve({ locale: "en-US" }) };

describe("Home page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
    mockPageHome.mockResolvedValue(contentfulData);
  });

  it("renders all CMS sections and the navbar", async () => {
    render(await Home(defaultProps));

    expect(screen.getByRole("navigation", { name: /main navigation/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /hero/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /mission/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /features/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /partners/i })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: /footer/i })).toBeInTheDocument();
  });

  it("never reads the session on the server, so the page can be cached", async () => {
    render(await Home(defaultProps));

    expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
    expect(auth).not.toHaveBeenCalled();
  });

  it("handles empty Contentful collections", async () => {
    mockPageHome.mockResolvedValue({
      pageHomeHeroCollection: { items: [] },
      pageHomeMissionCollection: { items: [] },
      pageHomeFeaturesCollection: { items: [] },
      pageHomePartnersCollection: { items: [] },
      footerCollection: { items: [] },
      landingMetadataCollection: { items: [] },
    });

    render(await Home(defaultProps));

    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });

  it("renders not found for a missing root file before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      Home({ params: Promise.resolve({ locale: "apple-touch-icon.png" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(mockPageHome).not.toHaveBeenCalled();
  });
});

describe("generateMetadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPageHome.mockResolvedValue(contentfulData);
  });

  it("returns title and description from Contentful", async () => {
    const metadata = await generateMetadata(defaultProps);

    expect(metadata.title).toBe("Page Title");
    expect(metadata.description).toBe("Page desc");
  });

  it("returns undefined when CMS fields are null", async () => {
    mockPageHome.mockResolvedValue({
      ...contentfulData,
      landingMetadataCollection: { items: [{ title: null, description: null }] },
    });

    const metadata = await generateMetadata(defaultProps);

    expect(metadata.title).toBeUndefined();
    expect(metadata.description).toBeUndefined();
  });

  it("answers a missing root file with not found before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      generateMetadata({ params: Promise.resolve({ locale: "apple-touch-icon.png" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(mockPageHome).not.toHaveBeenCalled();
  });
});
