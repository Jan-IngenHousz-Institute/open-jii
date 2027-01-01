import { render, screen } from "@/test/test-utils";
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

  it("generates metadata with SEO fields and alternates", async () => {
    const metadata = await generateMetadata(params);
    expect(metadata.title).toBe("SEO Title");
    expect(metadata.description).toBe("SEO Desc");
    expect(metadata.alternates).toEqual({
      canonical: "/en-US/blog/test-post",
      languages: { "en-US": "/en-US/blog/test-post" },
    });
  });

  it("answers an unknown locale with not found before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      generateMetadata({ params: Promise.resolve({ locale: "fr-FR", slug: "test-post" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(mockBlogDetail).not.toHaveBeenCalled();
  });

  it("renders not found for an unknown locale before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      Page({ params: Promise.resolve({ locale: "fr-FR", slug: "test-post" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(mockBlogDetail).not.toHaveBeenCalled();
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

  it("builds no post ahead for an unknown locale", async () => {
    await expect(generateStaticParams({ params: { locale: "api" } })).resolves.toEqual([]);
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
});
