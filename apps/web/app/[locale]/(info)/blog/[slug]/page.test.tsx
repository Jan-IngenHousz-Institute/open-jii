import { render, screen } from "@/test/test-utils";
import { unpublishedLink } from "@/test/unpublished-link";
import type { ResolvedMetadata } from "next";
import { notFound } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import Page, { generateMetadata, generateStaticParams } from "./page";

const mockBlogDetail = vi.fn();
const mockSitemapPages = vi.fn();

vi.mock("~/components/cms/article/article-hero", () => ({
  ArticleHero: ({ article }: { article?: { title?: string } }) => (
    <section aria-label="article hero">{article?.title}</section>
  ),
}));
vi.mock("~/components/cms/article/article-content", () => ({
  ArticleContent: ({ article }: { article?: { title?: string } }) => (
    <article>{article?.title} content</article>
  ),
}));
vi.mock("~/components/cms/article/article-title-grid", () => ({
  ArticleTileGrid: ({ articles }: { articles: unknown[] }) => (
    <section aria-label="related posts">{articles.length} posts</section>
  ),
}));

vi.mock("~/components/cms/shared/container", () => ({
  Container: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const blogPost = {
  slug: "test-post",
  title: "Test Post",
  seoFields: {
    pageTitle: "SEO Title",
    pageDescription: "SEO Desc",
    nofollow: false,
    noindex: false,
  },
  relatedBlogPostsCollection: { items: [{ slug: "related-1", title: "Related 1" }] },
};

const defaultResult = {
  pageBlogPostCollection: { items: [blogPost] },
  pageLandingCollection: { items: [{ featuredBlogPost: { slug: "other" } }] },
};

describe("BlogDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getContentfulClients).mockResolvedValue({
      client: { pageBlogDetail: mockBlogDetail, sitemapPages: mockSitemapPages },
      previewClient: { pageBlogDetail: mockBlogDetail },
    } as never);
    mockBlogDetail.mockResolvedValue(defaultResult);
  });

  const params = { params: Promise.resolve({ locale: "en-US", slug: "test-post" }) };
  const siteCard = [{ url: "https://openjii.org/opengraph-image" }];
  const site = Promise.resolve({ openGraph: { images: siteCard } } as ResolvedMetadata);

  it("generates metadata with SEO fields and alternates", async () => {
    const metadata = await generateMetadata(params, site);
    expect(metadata.title).toBe("SEO Title");
    expect(metadata.description).toBe("SEO Desc");
    expect(metadata.alternates).toEqual({
      canonical: "/en-US/blog/test-post",
      languages: { "en-US": "/en-US/blog/test-post" },
    });
  });

  const picture = (name: string, contentType: string) => ({
    url: `https://images.ctfassets.net/space/${name}`,
    width: 2400,
    height: 1260,
    description: name,
    contentType,
  });

  it.each([
    ["the picture for links", [picture("share.png", "image/png")], "image/jpeg", "share.png"],
    [
      "the first picture for links that other sites can show",
      [null, picture("share.svg", "image/svg+xml"), picture("second.png", "image/png")],
      "image/jpeg",
      "second.png",
    ],
    ["the cover without one", [], "image/jpeg", "cover"],
    ["the card of the site for a drawn cover", [], "image/svg+xml", null],
  ])("shares %s", async (_name, items, coverType, shown) => {
    const post = {
      ...blogPost,
      seoFields: { ...blogPost.seoFields, shareImagesCollection: { items } },
      featuredImage: picture("cover", coverType),
    };
    mockBlogDetail.mockResolvedValue({
      ...defaultResult,
      pageBlogPostCollection: { items: [post] },
    });
    const images = shown
      ? [
          {
            url: `https://images.ctfassets.net/space/${shown}?w=1200`,
            width: 1200,
            height: 630,
            alt: shown,
          },
        ]
      : siteCard;
    const words = { title: "SEO Title", description: "SEO Desc", images };
    const { openGraph, twitter } = await generateMetadata(params, site);
    expect(openGraph).toMatchObject({ ...words, type: "article", url: "/en-US/blog/test-post" });
    expect(twitter).toMatchObject(words);
  });

  it("shares the title and summary of a post without a picture or search fields", async () => {
    const post = { ...blogPost, shortDescription: "What it is about", seoFields: null };
    mockBlogDetail.mockResolvedValue({
      ...defaultResult,
      pageBlogPostCollection: { items: [post] },
    });
    const { openGraph } = await generateMetadata(params, site);
    expect(openGraph).toMatchObject({ title: "Test Post", description: "What it is about" });
  });

  it("builds every published post ahead in the locale its layout builds", async () => {
    mockSitemapPages.mockResolvedValue({
      pageBlogPostCollection: { items: [{ slug: "first" }, null, { slug: "second" }] },
    });

    const params = await generateStaticParams({ params: { locale: "en-US" } });

    expect(mockSitemapPages).toHaveBeenCalledWith({ locale: "en-US" });
    expect(params).toEqual([{ slug: "first" }, { slug: "second" }]);
  });

  it("builds no post ahead when the layout built no locale", async () => {
    await expect(generateStaticParams({ params: {} })).resolves.toEqual([]);
    expect(mockSitemapPages).not.toHaveBeenCalled();
  });

  it("calls notFound when blog post does not exist", async () => {
    mockBlogDetail.mockResolvedValue({
      pageBlogPostCollection: { items: [] },
      pageLandingCollection: { items: [{}] },
    });
    await Page(params).catch(() => undefined);
    expect(notFound).toHaveBeenCalled();
  });

  it("renders article hero and content", async () => {
    const ui = await Page(params);
    render(ui);
    expect(screen.getByRole("region", { name: /article hero/i })).toHaveTextContent("Test Post");
    expect(screen.getByRole("article")).toHaveTextContent("Test Post content");
  });

  it("shows related posts when available", async () => {
    const ui = await Page(params);
    render(ui);
    expect(screen.getByRole("region", { name: /related posts/i })).toHaveTextContent("1 posts");
  });

  it("hides related section when no related posts", async () => {
    mockBlogDetail.mockResolvedValue({
      pageBlogPostCollection: {
        items: [{ ...blogPost, relatedBlogPostsCollection: { items: [] } }],
      },
      pageLandingCollection: { items: [{}] },
    });
    const ui = await Page(params);
    render(ui);
    expect(screen.queryByRole("region", { name: /related posts/i })).not.toBeInTheDocument();
  });

  it("keeps the article, without an empty section, when its related post is not published", async () => {
    mockBlogDetail.mockRejectedValue(
      unpublishedLink({
        pageBlogPostCollection: {
          items: [{ ...blogPost, relatedBlogPostsCollection: { items: [null] } }],
        },
        pageLandingCollection: { items: [{}] },
      }),
    );
    render(await Page(params));
    expect(screen.getByRole("article")).toHaveTextContent("Test Post content");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});
