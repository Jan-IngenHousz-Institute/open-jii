import { render, screen } from "@/test/test-utils";
import { draftMode } from "next/headers";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { hasPublicAssistant } from "~/components/cms/public-assistant/load-public-assistant";
import { hasPublicProduct } from "~/components/cms/public-product/load-public-product";

import Home, { generateMetadata } from "./page";

const {
  mockPageHome,
  mockPublicHome,
  mockPublicHomeDrafts,
  mockHomeProduct,
  mockHomeProductDrafts,
  mockPublicPlots,
} = vi.hoisted(() => ({
  mockHomeProduct: vi.fn(),
  mockHomeProductDrafts: vi.fn(),
  mockPageHome: vi.fn(),
  mockPublicPlots: vi.fn(),
  mockPublicHome: vi.fn(),
  mockPublicHomeDrafts: vi.fn(),
}));
vi.mock("~/lib/contentful", () => ({
  buildTimeLocaleParams: () => Promise.resolve([]),
  getContentfulClients: () =>
    Promise.resolve({
      client: {
        pageHome: mockPageHome,
        publicHome: mockPublicHome,
        publicHomeProduct: mockHomeProduct,
        publicPlots: mockPublicPlots,
      },
      previewClient: {
        pageHome: mockPageHome,
        publicHome: mockPublicHomeDrafts,
        publicHomeProduct: mockHomeProductDrafts,
        publicPlots: mockPublicPlots,
      },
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

vi.mock("~/components/cms/public-assistant/load-public-assistant", () => ({
  hasPublicAssistant: vi.fn(),
  loadPublicAssistant: () => Promise.resolve(null),
}));
vi.mock("~/components/cms/public-product/load-public-product", () => ({
  hasPublicProduct: vi.fn(),
  loadPublicProduct: () => Promise.resolve(null),
}));
vi.mock("~/components/cms/public-page", () => ({
  PublicPage: ({ children }: { children: ReactNode }) => (
    <main aria-label="public page">{children}</main>
  ),
}));
vi.mock("~/components/cms/public-home/public-home", () => ({
  PublicHome: (props: {
    hero: { headline: string };
    preview: boolean;
    product: { product: { title: string } } | null;
    hasProductPage: boolean;
    hasAssistant: boolean;
    availablePlots: string[];
  }) => (
    <>
      <h1>
        {props.hero.headline} {props.preview ? "as a draft" : "as published"}
      </h1>
      {props.hasAssistant && <p>Assistant</p>}
      {props.product && <p>Software: {props.product.product.title}</p>}
      {props.hasProductPage && <p>Product page</p>}
      <p>Available plots: {props.availablePlots.join(",")}</p>
    </>
  ),
}));

const contentfulData = {
  pageHomeHeroCollection: { items: [{ title: "Hero" }] },
  pageHomeMissionCollection: { items: [{ title: "Mission" }] },
  pageHomeFeaturesCollection: { items: [{ title: "Features" }] },
  pageHomePartnersCollection: { items: [{ title: "Partners" }] },
  footerCollection: { items: [{ title: "Footer" }] },
  landingMetadataCollection: { items: [{ title: "Page Title", description: "Page desc" }] },
};

const publicHomeData = {
  pageHomeHeroCollection: { items: [{ headline: "Collect and compare" }] },
  pageHomeFeaturesCollection: {
    items: [
      {
        sectionsCollection: { items: [null, { title: "Measure" }] },
        featuredPlot: { plot: "barley-week", title: "Barley" },
      },
    ],
  },
  landingMetadataCollection: { items: [{ title: "New Title", description: "New desc" }] },
};
const unpublished = {
  pageHomeHeroCollection: { items: [{ headline: null }] },
  pageHomeFeaturesCollection: { items: [{ sectionsCollection: { items: [] } }] },
};

const software = (title: string) => ({
  pageHomeFeaturesCollection: { items: [{ product: { title } }] },
});

const defaultProps = { params: Promise.resolve({ locale: "en-US" }) };

describe("Home page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
    mockPageHome.mockResolvedValue(contentfulData);
    mockPublicHome.mockResolvedValue(unpublished);
    mockPublicHomeDrafts.mockResolvedValue(publicHomeData);
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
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
});

describe("Home page of 2027", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPageHome.mockResolvedValue(contentfulData);
    mockPublicHome.mockResolvedValue(publicHomeData);
    mockPublicPlots.mockResolvedValue({ pageHomeFeaturesCollection: { items: [] } });
    mockPublicHomeDrafts.mockResolvedValue(publicHomeData);
    mockHomeProduct.mockResolvedValue(software("published"));
    mockHomeProductDrafts.mockResolvedValue(software("draft"));
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  });

  const isNew = async () => {
    const { unmount } = render(await Home(defaultProps));
    const heading = screen.queryByRole("heading")?.textContent ?? null;
    expect(screen.queryByRole("main", { name: "public page" }) !== null).toBe(!!heading);
    expect(screen.queryByRole("region", { name: "hero" }) !== null).toBe(!heading);
    unmount();
    return heading;
  };

  it("passes only plots with usable titles and charts to the home page", async () => {
    const items = [
      null,
      { title: null, plot: "barley-week" },
      { title: "Unknown", plot: "typo" },
      { title: "Tomatoes", plot: "tomato-leaf-temperature" },
    ];
    mockPublicPlots.mockResolvedValue({
      pageHomeFeaturesCollection: { items: [{ plotsCollection: { items } }] },
    });
    render(await Home(defaultProps));
    expect(screen.getByText("Available plots: tomato-leaf-temperature")).toBeVisible();
  });

  it("keeps the launched home without plot links when the plots query fails", async () => {
    mockPublicPlots.mockRejectedValue(new Error("Plots unavailable"));
    render(await Home(defaultProps));
    expect(screen.getByRole("heading")).toHaveTextContent("Collect and compare as published");
    expect(screen.getByText("Available plots:")).toBeVisible();
  });

  it("takes over, with its header and footer, once its content is published", async () => {
    expect(await isNew()).toBe("Collect and compare as published");
    expect(mockPageHome).not.toHaveBeenCalled();
    expect(await generateMetadata(defaultProps)).toEqual({
      title: "New Title",
      description: "New desc",
    });
  });

  it.each(["pageHomeHeroCollection", "pageHomeFeaturesCollection"] as const)(
    "waits while %s is not published",
    async (collection) => {
      mockPublicHome.mockResolvedValue({
        ...publicHomeData,
        [collection]: unpublished[collection],
      });
      expect(await isNew()).toBeNull();
      mockPublicHome.mockResolvedValue({ ...publicHomeData, [collection]: { items: [] } });
      expect(await isNew()).toBeNull();
    },
  );

  it("leaves today's page alone when its own query fails", async () => {
    mockPublicHome.mockRejectedValue(new Error("Unknown field headline"));
    expect(await isNew()).toBeNull();
    expect((await generateMetadata(defaultProps)).title).toBe("Page Title");
  });

  it.each([true, false])("shows its assistant section only with that page: %s", async (has) => {
    vi.mocked(hasPublicAssistant).mockResolvedValue(has);
    render(await Home(defaultProps));
    expect(screen.queryAllByText("Assistant")).toHaveLength(has ? 1 : 0);
  });

  it.each([true, false])("knows whether there is a Product page: %s", async (has) => {
    vi.mocked(hasPublicProduct).mockResolvedValue(has);
    render(await Home(defaultProps));
    expect(screen.queryAllByText("Product page")).toHaveLength(has ? 1 : 0);
  });

  it("shows the software as published, and as a draft in draft mode", async () => {
    const { unmount } = render(await Home(defaultProps));
    expect(screen.getByText("Software: published")).toBeVisible();
    unmount();
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    render(await Home(defaultProps));
    expect(screen.getByText("Software: draft")).toBeVisible();
  });

  it("stands without the software when its query fails", async () => {
    mockHomeProduct.mockRejectedValue(new Error("Unknown field worksWith"));
    expect(await isNew()).toBe("Collect and compare as published");
  });

  it("shows drafts in draft mode only", async () => {
    mockPublicHome.mockResolvedValue(unpublished);
    expect(await isNew()).toBeNull();
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    expect(await isNew()).toBe("Collect and compare as a draft");
    expect(mockPublicHomeDrafts).toHaveBeenCalledWith({ locale: "en-US", preview: true });
  });
});

describe("generateMetadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPageHome.mockResolvedValue(contentfulData);
    mockPublicHome.mockResolvedValue(unpublished);
    mockPublicHomeDrafts.mockResolvedValue(publicHomeData);
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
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
});
