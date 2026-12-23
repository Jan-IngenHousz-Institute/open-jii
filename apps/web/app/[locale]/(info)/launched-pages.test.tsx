import { heroFixture, sectionsFixture } from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { screen, userEvent, within } from "@/test/test-utils";
import { unpublishedLink } from "@/test/unpublished-link";
import type { Document } from "@contentful/rich-text-types";
import { notFound } from "next/navigation";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import ArticlePage from "./blog/[slug]/page";
import BlogPage from "./blog/page";
import CookiePolicyPage from "./cookie-policy/page";
import FaqPage from "./faq/page";
import PoliciesPage from "./policies/page";
import ReleaseNotePage from "./releases/[slug]/page";
import ReleasesPage from "./releases/page";
import TermsPage from "./terms-and-conditions/page";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const sys = (id: string) => ({ id, publishedAt: null, environmentId: "master" });
const items = (...entries: unknown[]) => ({ items: entries });
const words = (value: string) => ({ nodeType: "text", value, marks: [], data: {} });
const block = (nodeType: string, ...content: object[]) => ({ nodeType, data: {}, content });
const document = (...content: object[]) => block("document", ...content) as unknown as Document;
const paragraph = (value: string) => block("paragraph", words(value));
const rich = (...content: object[]) => ({
  json: document(...content),
  links: { entries: { block: [] } },
});
const image = {
  __typename: "Asset",
  sys: { id: "leaf" },
  title: "Leaf",
  description: null,
  url: "https://images.ctfassets.net/leaf.jpg",
  width: 800,
  height: 600,
  contentType: "image/jpeg",
};

const post = (slug: string, fields: object = {}) => ({
  __typename: "PageBlogPost",
  sys: sys(slug),
  slug,
  title: `Post ${slug}`,
  shortDescription: `About ${slug}`,
  publishedDate: "2026-06-22",
  author: { __typename: "ComponentAuthor", sys: sys("a"), name: "Ada", profession: "Botanist" },
  featuredImage: image,
  content: rich(block("heading-4", words("Results")), paragraph("It grew.")),
  ...fields,
});
const note = (slug: string, fields: object = {}) => ({
  __typename: "ComponentReleaseNote",
  sys: sys(slug),
  slug,
  title: `Release ${slug}`,
  summary: `What changed in ${slug}`,
  category: "new_feature",
  surfaces: "both",
  publishedAt: "2026-07-23T00:00+02:00",
  body: rich(paragraph("Faster uploads.")),
  media: null,
  cta: { __typename: "ComponentButton", sys: sys("cta"), label: "Get the app", url: "/platform" },
  ...fields,
});
const policy = {
  sys: sys("policy"),
  title: "Privacy",
  content: rich(
    block("heading-4", words("Who we are")),
    paragraph("An institute."),
    block("heading-4", words("Your rights")),
    {
      ...block("paragraph", words("Write to "), {
        ...block("hyperlink", words("us")),
        data: { uri: "mailto:openjii@jii.org" },
      }),
    },
  ),
};

const answers = {
  publicHome: vi.fn(),
  pageBlog: vi.fn(),
  pageBlogDetail: vi.fn(),
  allReleaseNotes: vi.fn(),
  releasesPhoto: vi.fn(),
  releaseNoteBySlug: vi.fn(),
  pageFaq: vi.fn(),
  pagePolicies: vi.fn(),
  pageTermsAndConditions: vi.fn(),
  pageCookiePolicy: vi.fn(),
};
const params = <T extends object>(more?: T) => ({
  params: Promise.resolve({ locale: "en-US", ...more } as { locale: string } & T),
});
const show = async (page: Promise<unknown>) => renderPublic((await page) as ReactElement);
const links = () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));
const headings = (level: number) =>
  screen.getAllByRole("heading", { level }).map(({ textContent }) => textContent);
const openingKind = () =>
  window.document.querySelector("[data-public-opening]")?.getAttribute("data-public-opening");

beforeEach(() => {
  answers.publicHome.mockReset().mockResolvedValue({
    pageHomeHeroCollection: items(heroFixture),
    pageHomeFeaturesCollection: items(sectionsFixture),
  });
  answers.pageBlog.mockReset().mockResolvedValue({
    pageLandingCollection: items({
      featuredBlogPost: post("old", { publishedDate: "2025-12-15" }),
    }),
    pageBlogPostCollection: items(post("new"), post("old"), post("draft", { slug: null })),
  });
  answers.pageBlogDetail.mockReset().mockResolvedValue({
    pageLandingCollection: items(),
    pageBlogPostCollection: items(
      post("new", { relatedBlogPostsCollection: items(post("old"), null) }),
    ),
  });
  answers.allReleaseNotes.mockReset().mockResolvedValue({
    componentReleaseNoteCollection: items(
      note("c", { category: "improvement", surfaces: "mobile" }),
      note("b", { media: image }),
      note("a"),
    ),
  });
  answers.releasesPhoto.mockReset().mockResolvedValue({ landingMetadataCollection: items() });
  answers.releaseNoteBySlug.mockReset().mockResolvedValue({
    componentReleaseNoteCollection: items(note("b", { media: image })),
  });
  answers.pageFaq.mockReset().mockResolvedValue({
    pageFaqCollection: items({
      sys: sys("faq"),
      title: "Questions",
      intro: "Common ones",
      questionsCollection: items(
        { sys: sys("q1"), question: "Is it free?", answer: rich(paragraph("Yes, it is.")) },
        { sys: sys("q2"), question: null, answer: null },
      ),
    }),
  });
  answers.pagePolicies.mockReset().mockResolvedValue({ pagePoliciesCollection: items(policy) });
  answers.pageTermsAndConditions
    .mockReset()
    .mockResolvedValue({ pageTermsAndConditionsCollection: items(policy) });
  answers.pageCookiePolicy
    .mockReset()
    .mockResolvedValue({ pageCookiePolicyCollection: items(policy) });
  vi.mocked(notFound).mockImplementation(() => {
    throw new Error("not found");
  });
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: answers,
    previewClient: answers,
  } as never);
});

describe("the reading pages once the new site is published", () => {
  it("leads the blog with the featured post, and makes every post one link", async () => {
    await show(BlogPage(params()));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Blog");
    const stories = screen.getAllByRole("article");
    expect(stories.map((story) => within(story).getAllByRole("link").length)).toEqual([1, 1]);
    expect(links()).toEqual(["/en-US/blog/old", "/en-US/blog/new"]);
    expect(stories[0]).toHaveTextContent("December 15, 2025");
  });

  it("shows the blog without a featured post", async () => {
    answers.pageBlog.mockResolvedValue({
      pageLandingCollection: items({ featuredBlogPost: null }),
      pageBlogPostCollection: items(post("new")),
    });
    await show(BlogPage(params()));
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("lists the posts after the first seven by day and title only", async () => {
    const slugs = Array.from({ length: 9 }, (_, index) => `p${index}`);
    answers.pageBlog.mockResolvedValue({
      pageLandingCollection: items({ featuredBlogPost: post("p0") }),
      pageBlogPostCollection: items(...slugs.map((slug) => post(slug))),
    });
    await show(BlogPage(params()));
    expect(screen.getAllByRole("article")).toHaveLength(7);
    expect(links()).toEqual(slugs.map((slug) => `/en-US/blog/${slug}`));
    const [older, ...others] = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(others).toHaveLength(1);
    expect(older).toHaveTextContent("June 22, 2026Post p7");
    expect(older).not.toHaveTextContent("About p7");
  });

  it.each([
    ["with its photo", { openingPhoto: image, openingPhotoAlt: "A field" }, "photo"],
    ["on the page itself without a photo", {}, "page"],
  ])("opens the blog %s", async (_name, fields, opening) => {
    answers.pageBlog.mockResolvedValue({
      pageLandingCollection: items({ featuredBlogPost: null, ...fields }),
      pageBlogPostCollection: items(post("new")),
    });
    await show(BlogPage(params()));
    expect(openingKind()).toBe(opening);
    expect(screen.queryAllByRole("img", { name: "A field" })).toHaveLength(
      opening === "photo" ? 1 : 0,
    );
  });

  it.each([
    ["the page's colour under a chart that lies over the photo", image, true],
    ["a chart as it is without a photo", null, false],
  ])("leads the blog with %s", async (_name, openingPhoto, hasSurface) => {
    const chart = { ...image, contentType: "image/svg+xml", description: "Leaf temperature" };
    answers.pageBlog.mockResolvedValue({
      pageLandingCollection: items({
        featuredBlogPost: post("chart", { featuredImage: chart }),
        openingPhoto,
      }),
      pageBlogPostCollection: items(post("new", { featuredImage: chart })),
    });
    await show(BlogPage(params()));
    const surfaces = screen
      .getAllByRole("article")
      .map((story) => story.querySelector(".bg-background") !== null);
    expect(surfaces).toEqual([hasSurface, false]);
  });

  it("shows an article with its author, day, text and related articles", async () => {
    await show(ArticlePage(params({ slug: "new" })));
    expect(screen.getByRole("heading", { level: 1, name: "Post new" })).toBeInTheDocument();
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.getAllByText("June 22, 2026")[0]).toHaveAttribute("datetime", "2026-06-22");
    expect(screen.getByRole("heading", { level: 2, name: "Results" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Post old" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All articles" })).toHaveAttribute(
      "href",
      "/en-US/blog",
    );
  });

  it("puts the latest release on the opening and the others under their months", async () => {
    answers.allReleaseNotes.mockResolvedValue({
      componentReleaseNoteCollection: items(
        note("d", { category: "improvement", surfaces: "mobile" }),
        note("c"),
        note("b", { media: image }),
        note("a", { publishedAt: "2025-12-01T00:00+01:00" }),
      ),
    });
    await show(ReleasesPage(params()));
    // The day the editor entered, not the one before it in UTC.
    const latest = screen.getByRole("article");
    expect(latest).toHaveTextContent("July 23, 2026Release d");
    expect(latest).toHaveTextContent("Improvement, Mobile");
    expect(headings(2)).toEqual(["Release d", "July 2026", "December 2025"]);
    expect(headings(3)).toEqual(["Release c", "Release b", "Release a"]);
    expect(links()).toEqual(["d", "c", "b", "a"].map((slug) => `/en-US/releases/${slug}`));
  });

  it.each([
    ["with its photo", { releasesPhoto: image, releasesPhotoAlt: "A leaf" }, 1],
    ["without a photo", { releasesPhoto: null, releasesPhotoAlt: null }, 0],
  ])("opens the releases %s, always with the latest one", async (_name, fields, photos) => {
    answers.releasesPhoto.mockResolvedValue({ landingMetadataCollection: items(fields) });
    await show(ReleasesPage(params()));
    expect(screen.queryAllByRole("img", { name: "A leaf" })).toHaveLength(photos);
    expect(openingKind()).toBe("page");
    expect(screen.getByRole("article")).toHaveTextContent("Release c");
  });

  it("shows the releases when their photo cannot be read", async () => {
    answers.releasesPhoto.mockRejectedValue(new Error("offline"));
    await show(ReleasesPage(params()));
    expect(openingKind()).toBe("page");
    expect(screen.getByRole("article")).toHaveTextContent("Release c");
  });

  it("narrows the releases to one kind, the latest one included", async () => {
    await show(ReleasesPage(params()));
    const kinds = within(screen.getByRole("group", { name: "Show releases by kind" }));
    expect(kinds.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "All",
      "New feature",
      "Improvement",
    ]);
    expect(headings(3)).toEqual(["Release b", "Release a"]);
    await userEvent.click(kinds.getByRole("button", { name: "Improvement" }));
    expect(kinds.getByRole("button", { name: "Improvement" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(headings(3)).toEqual(["Release c"]);
    await userEvent.click(kinds.getByRole("button", { name: "All" }));
    expect(headings(3)).toEqual(["Release b", "Release a"]);
  });

  it("says when there are no releases yet", async () => {
    answers.allReleaseNotes.mockResolvedValue({ componentReleaseNoteCollection: items() });
    await show(ReleasesPage(params()));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "No releases published yet",
    );
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("shows a release with its link and the releases around it", async () => {
    await show(ReleaseNotePage(params({ slug: "b" })));
    expect(screen.getByRole("heading", { level: 1, name: "Release b" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Get the app" })).toHaveAttribute(
      "href",
      "/en-US/platform",
    );
    const others = within(screen.getByRole("navigation", { name: "Releases" }));
    expect(others.getAllByRole("link").map(({ textContent }) => textContent)).toEqual([
      "PreviousRelease a",
      "NextRelease c",
    ]);
  });

  it("opens the answers without scripts", async () => {
    const page = serverMarkup((await FaqPage(params())) as ReactElement);
    const [question, ...others] = page.querySelectorAll("details");
    expect(others).toHaveLength(0);
    expect(question.querySelector("summary")).toHaveTextContent("Is it free?");
    expect(question).toHaveTextContent("Yes, it is.");
  });

  it("shows the first sentence of an answer, and says it only once", async () => {
    answers.pageFaq.mockResolvedValue({
      pageFaqCollection: items({
        sys: sys("faq"),
        title: "Questions",
        questionsCollection: items({
          sys: sys("q1"),
          question: "Is it free?",
          answer: rich(paragraph("Yes, version 2.1 is. Ask us for more.")),
        }),
      }),
    });
    await show(FaqPage(params()));
    const preview = screen.getByText("Yes, version 2.1 is.");
    expect(preview.closest("[aria-hidden]")).toBeInTheDocument();
    const answer = screen.getByText("Yes, version 2.1 is. Ask us for more.");
    expect(answer.closest("[aria-hidden]")).toBeNull();
    expect(screen.getByRole("link", { name: "openjii@jii.org" })).toHaveAttribute(
      "href",
      "mailto:openjii@jii.org",
    );
  });

  it("keeps the other questions when one of them is not published", async () => {
    const question = { sys: sys("q1"), question: "Is it free?", answer: rich(paragraph("Yes.")) };
    answers.pageFaq.mockRejectedValue(
      unpublishedLink({
        pageFaqCollection: items({
          sys: sys("faq"),
          title: "Questions",
          questionsCollection: items(null, question),
        }),
      }),
    );
    await show(FaqPage(params()));
    expect(headings(2)).toEqual(["Is it free?", "Still have a question?"]);
  });

  it.each([
    ["policies", PoliciesPage],
    ["terms", TermsPage],
    ["cookie policy", CookiePolicyPage],
  ])("lists the sections of the %s, each a link to its heading", async (_name, Page) => {
    await show(Page(params()));
    const [sections] = screen.getAllByRole("navigation", { name: "On this page" });
    const links = within(sections).getAllByRole("link");
    expect(links.map(({ textContent }) => textContent)).toEqual(["Who we are", "Your rights"]);
    for (const link of links) {
      const heading = screen.getByRole("heading", { level: 2, name: link.textContent });
      expect(link).toHaveAttribute("href", `#${heading.id}`);
    }
    expect(screen.getByRole("link", { name: "us" })).toHaveAttribute(
      "href",
      "mailto:openjii@jii.org",
    );
  });

  it.each([
    ["FAQ", FaqPage, answers.pageFaq, "pageFaqCollection"],
    ["policies", PoliciesPage, answers.pagePolicies, "pagePoliciesCollection"],
    ["terms", TermsPage, answers.pageTermsAndConditions, "pageTermsAndConditionsCollection"],
    ["cookie policy", CookiePolicyPage, answers.pageCookiePolicy, "pageCookiePolicyCollection"],
  ])("is not found while the %s entry is missing", async (_name, Page, query, collection) => {
    query.mockResolvedValue({ [collection]: items() });
    await expect(Page(params())).rejects.toThrow("not found");
  });
});
