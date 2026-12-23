import { assertExists, render, screen } from "@/test/test-utils";
import { unpublishedLink } from "@/test/unpublished-link";
import { notFound } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import Page, { generateMetadata } from "./page";

const mockPageBlog = vi.fn();

vi.mock("~/components/cms/article/article-hero", () => ({
  ArticleHero: ({ article }: { article?: { title?: string } }) => (
    <section aria-label="featured hero">{article?.title}</section>
  ),
}));
vi.mock("~/components/cms/article/article-title-grid", () => ({
  ArticleTileGrid: ({ articles }: { articles: unknown[] }) => (
    <section aria-label="post grid">{articles.length} posts</section>
  ),
}));

vi.mock("~/components/cms/shared/container", () => ({
  Container: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/translations-provider", () => ({
  TranslationsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const featuredPost = { slug: "featured", title: "Featured Post" };
const otherPosts = [
  { slug: "post-1", title: "Post 1" },
  { slug: "post-2", title: "Post 2" },
];

const defaultResult = {
  pageLandingCollection: {
    items: [
      {
        featuredBlogPost: featuredPost,
        seoFields: { pageTitle: "Blog", pageDescription: "Our blog" },
      },
    ],
  },
  pageBlogPostCollection: { items: [featuredPost, ...otherPosts] },
};

describe("BlogLandingPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getContentfulClients).mockResolvedValue({
      client: { pageBlog: mockPageBlog },
      previewClient: { pageBlog: mockPageBlog },
    } as never);
    mockPageBlog.mockResolvedValue(defaultResult);
  });

  const params = { params: Promise.resolve({ locale: "en-US" }) };

  it("generates metadata with SEO fields", async () => {
    const metadata = await generateMetadata(params);
    expect(metadata.title).toBe("Blog");
    expect(metadata.description).toBe("Our blog");
    expect(metadata.alternates).toEqual({
      canonical: "/en-US/blog",
      languages: { "en-US": "/en-US/blog" },
    });
  });

  it("calls notFound when landing page is missing", async () => {
    mockPageBlog.mockResolvedValue({
      pageLandingCollection: { items: [] },
      pageBlogPostCollection: { items: [] },
    });
    await Page(params).catch(() => undefined);
    expect(notFound).toHaveBeenCalled();
  });

  it("renders featured hero and post grid", async () => {
    const ui = await Page(params);
    assertExists(ui, "Page should return a UI element for this fixture");
    render(ui);
    expect(screen.getByRole("region", { name: /featured hero/i })).toHaveTextContent(
      "Featured Post",
    );
    expect(screen.getByRole("region", { name: /post grid/i })).toHaveTextContent("2 posts");
  });

  it("leaves out entries that are not published, which take no place in the grid", async () => {
    const posts = Array.from({ length: 6 }, (_, index) => ({ slug: `post-${index}` }));
    mockPageBlog.mockRejectedValue(
      unpublishedLink({ ...defaultResult, pageBlogPostCollection: { items: [null, ...posts] } }),
    );
    render(<>{await Page(params)}</>);
    expect(screen.getByRole("region", { name: /post grid/i })).toHaveTextContent("6 posts");
  });

  it("still lists the posts when the featured one is not published", async () => {
    mockPageBlog.mockRejectedValue(
      unpublishedLink({
        pageLandingCollection: { items: [{ featuredBlogPost: null, seoFields: null }] },
        pageBlogPostCollection: { items: otherPosts },
      }),
    );
    render(<>{await Page(params)}</>);
    expect(screen.queryByRole("region", { name: /featured hero/i })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /post grid/i })).toHaveTextContent("2 posts");
  });

  it("returns undefined when no featured post or no posts", async () => {
    mockPageBlog.mockResolvedValue({
      pageLandingCollection: { items: [{ featuredBlogPost: null, seoFields: null }] },
      pageBlogPostCollection: { items: [] },
    });
    const ui = await Page(params);
    expect(ui).toBeUndefined();
  });
});
