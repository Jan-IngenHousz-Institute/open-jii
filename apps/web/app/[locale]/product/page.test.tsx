import { stubIntersectionObserver } from "@/test/intersection-observer";
import {
  assistantFixture,
  heroFixture,
  paragraph,
  quote,
  richText,
  sectionsFixture,
} from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { screen, userEvent, within } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentfulPreviewProvider } from "~/components/cms/contentful/ctf-preview-provider";
import { hasPublicProduct } from "~/components/cms/public-product/load-public-product";
import { getContentfulClients } from "~/lib/contentful";
import { isFeatureFlagEnabled } from "~/lib/posthog-server";

import type {
  ProductFeatureFieldsFragment,
  PublicProductFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";

import ProductPage, { generateMetadata } from "./page";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.mock("~/lib/posthog-server", () => ({ isFeatureFlagEnabled: vi.fn() }));
vi.mock("~/components/cms/public-page", () => ({
  PublicPage: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

type ProductEntry = NonNullable<PublicProductFieldsFragment["productPage"]>;
type ChapterEntry = NonNullable<NonNullable<ProductEntry["partsCollection"]>["items"][number]>;

const publicHome = vi.fn();
const publicAssistant = vi.fn();
const publicProduct = vi.fn();
const publicProductDrafts = vi.fn();
const props = { params: Promise.resolve({ locale: "en-US" }) };

const picture = (name: string) => ({
  __typename: "Asset" as const,
  sys: { id: name },
  title: name,
  description: `Description of ${name}`,
  width: 3200,
  height: 2000,
  contentType: "image/png",
  url: `https://images.ctfassets.net/space/${name}.png`,
});

function feature(
  title: string,
  fields: Partial<ProductFeatureFieldsFragment> = {},
): ProductFeatureFieldsFragment {
  return {
    __typename: "ComponentFeature",
    sys: { id: title.toLowerCase().replaceAll(" ", "-") },
    title,
    subtitle: null,
    text: richText(paragraph(`About: ${title}`)),
    image: null,
    imageDark: null,
    imageNarrow: null,
    imageNarrowDark: null,
    imageAlt: null,
    imageFocus: null,
    anchor: null,
    link: null,
    plot: null,
    caption: null,
    limits: null,
    ...fields,
  };
}

const chapter = (
  title: string,
  anchor: string | null,
  parts: ProductFeatureFieldsFragment[] = [],
  fields: Partial<ProductFeatureFieldsFragment> = {},
): ChapterEntry => ({
  ...feature(title, { anchor, ...fields }),
  partsCollection: { items: parts },
});

const chapters = [
  chapter(
    "Analyze in the browser",
    "web-platform",
    [
      feature("Write the method", { image: picture("workbook"), imageAlt: "A workbook" }),
      feature("See the readings", { image: picture("table"), imageAlt: "A table" }),
    ],
    { subtitle: "Web platform" },
  ),
  chapter("Measure with a phone", "phone-app", [
    feature("On an iPhone?", { anchor: "iphone" }),
    feature("Answer", { image: picture("question"), imageAlt: "A question" }),
  ]),
  chapter("Leave sensors", "sensors", [feature("See what is online")]),
  chapter("Decide who sees it", "data-and-sharing", [
    feature("Keep it private", { anchor: "embargo", caption: "Example timeline" }),
    feature("Take the data with you", { image: picture("export"), imageAlt: "The export" }),
  ]),
  chapter("Use your own scripts", "api"),
  chapter("Ask an assistant", "assistants", [], {
    text: richText(quote("Which tables are there?"), paragraph("It reads private data.")),
  }),
];

const answer = (page: Partial<ProductEntry> | null = {}) => ({
  pageHomeFeaturesCollection: {
    items: [
      {
        __typename: "PageHomeFeatures",
        sys: { id: "features" },
        productSeo: null,
        productPage: page && {
          ...feature("What you can do"),
          partsCollection: { items: chapters },
          ...page,
        },
      },
    ],
  },
});

const titles = () =>
  screen.getAllByRole("heading", { level: 2 }).map(({ textContent }) => textContent);

beforeEach(() => {
  publicHome.mockReset().mockResolvedValue({
    pageHomeHeroCollection: { items: [heroFixture] },
    pageHomeFeaturesCollection: { items: [sectionsFixture] },
  });
  publicAssistant.mockReset().mockResolvedValue({
    pageHomeFeaturesCollection: { items: [assistantFixture] },
  });
  publicProduct.mockReset().mockResolvedValue(answer());
  publicProductDrafts.mockReset().mockResolvedValue(answer({ title: "Draft title" }));
  vi.mocked(isFeatureFlagEnabled).mockReset().mockResolvedValue(true);
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(notFound).mockImplementation(() => {
    throw new Error("not found");
  });
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicHome, publicAssistant, publicProduct },
    previewClient: { publicHome, publicAssistant, publicProduct: publicProductDrafts },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Product page", () => {
  it("shows every chapter in the editors' order, each with its own link target", async () => {
    renderPublic(await ProductPage(props));

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("What you can do");
    expect(titles()).toEqual(chapters.map(({ title }) => title));
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole(
      "link",
    );
    expect(links).toHaveLength(chapters.length);
    links.forEach((link, index) => {
      const { anchor, title } = chapters[index];
      expect(link).toHaveAttribute("href", `#${anchor}`);
      expect(document.getElementById(String(anchor))).toHaveAccessibleName(String(title));
    });
    expect(links[0]).toHaveTextContent("Web platform");
    expect(links[1]).toHaveTextContent("Measure with a phone");
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
    "shows a chapter with the anchor %s like any other",
    async (anchor) => {
      publicProduct.mockResolvedValue(
        answer({ partsCollection: { items: [chapter("Odd name", anchor)] } }),
      );
      renderPublic(await ProductPage(props));
      expect(titles()).toEqual(["Odd name"]);
      expect(screen.getByText("About: Odd name")).toBeVisible();
      expect(document.getElementById(anchor)).toHaveAccessibleName("Odd name");
    },
  );

  it("leads to each chapter when editors gave some of them the same anchor", async () => {
    const items = [
      chapter("One", "api"),
      chapter("Two", "api"),
      chapter("Three", "api-2"),
      chapter("Four", " api "),
      chapter("Five", null),
      chapter("Six", ""),
    ];
    publicProduct.mockResolvedValue(answer({ partsCollection: { items } }));
    const { container } = renderPublic(await ProductPage(props));
    const links = within(screen.getByRole("navigation", { name: "On this page" }))
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([
      ["One", "#api"],
      ["Two", "#api-3"],
      ["Three", "#api-2"],
      ["Four", "#api-4"],
    ]);
    for (const [title, href] of links)
      expect(document.getElementById(String(href).slice(1))).toHaveAccessibleName(String(title));
    const ids = [...container.querySelectorAll("section[id]")].map(({ id }) => id);
    expect(ids).toEqual(["api", "api-3", "api-2", "api-4"]);
  });

  it("folds complete facts and closes with the quick start beside sign-up", async () => {
    const user = userEvent.setup();
    const button = (label: string, url: string) => ({
      __typename: "ComponentButton" as const,
      sys: { id: label, environmentId: "master", publishedAt: null },
      label,
      url,
    });
    const details = chapter(
      "Practical details",
      "facts",
      [
        feature("Files", { link: button("Export a table", "https://example.org/export") }),
        feature("Empty", { text: richText(paragraph(" ")) }),
        feature("", { text: richText(paragraph("Missing title")) }),
      ],
      {
        subtitle: "Facts",
        link: button("Take your first measurement", "https://example.org/start"),
      },
    );
    publicProduct.mockResolvedValue(
      answer({
        link: button("Sign up for free", "/login"),
        partsCollection: { items: [...chapters, details] },
      }),
    );
    renderPublic(await ProductPage(props));
    expect(screen.getByRole("link", { name: "Facts" })).toHaveAttribute("href", "#facts");
    const facts = screen.getByRole("region", { name: "Practical details" });
    const rows = facts.querySelectorAll("summary");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Files");
    expect(screen.getByText("About: Files")).not.toBeVisible();
    await user.click(rows[0]);
    expect(screen.getByText("About: Files")).toBeVisible();
    expect(within(facts).getByRole("link", { name: "Export a table" })).toHaveAttribute(
      "href",
      "https://example.org/export",
    );
    const quick = screen.getByRole("link", { name: "Take your first measurement" });
    expect(quick).toHaveAttribute("href", "https://example.org/start");
    within(facts).getByRole("link", { name: "Export a table" }).focus();
    await user.tab();
    expect(quick).toHaveFocus();
    await user.tab();
    expect(document.activeElement).toHaveAccessibleName("Sign up for free");
    expect(document.activeElement).toHaveAttribute("href", "/en-US/login");
  });

  it("hides an empty facts chapter and its contents link", async () => {
    publicProduct.mockResolvedValue(
      answer({
        partsCollection: {
          items: [
            ...chapters,
            chapter("Practical details", "facts", [feature("No answer", { text: null })]),
          ],
        },
      }),
    );
    renderPublic(await ProductPage(props));
    expect(screen.queryByText("Practical details")).not.toBeInTheDocument();
  });

  it("says nothing about assistants while there is no assistant page", async () => {
    vi.mocked(isFeatureFlagEnabled).mockResolvedValue(false);
    renderPublic(await ProductPage(props));

    expect(titles()).not.toContain("Ask an assistant");
    expect(screen.queryByRole("link", { name: "Ask an assistant" })).not.toBeInTheDocument();
    expect(titles()).toContain("Use your own scripts");
  });

  it("does not wait long to learn whether there is an assistant page", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    try {
      publicAssistant.mockReturnValue(new Promise(() => undefined));
      const { hasPublicAssistant } = await import(
        "~/components/cms/public-assistant/load-public-assistant"
      );
      const answered = hasPublicAssistant("de-DE");
      await vi.advanceTimersByTimeAsync(2000);
      await expect(answered).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a chapter with an unknown or empty anchor, and leaves out one without a title", async () => {
    publicProduct.mockResolvedValue(
      answer({
        partsCollection: {
          items: [
            chapter("Something new", "something-new", [feature("A detail")]),
            chapter("Without an anchor", null),
            chapter("", "api"),
            null,
          ],
        },
      }),
    );
    renderPublic(await ProductPage(props));

    expect(titles()).toEqual(["Something new", "Without an anchor"]);
    expect(screen.getByRole("heading", { level: 3, name: "A detail" })).toBeInTheDocument();
    // One target is no list.
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("says how it stands with the iPhone beside the chapter's text, not as a step", async () => {
    renderPublic(await ProductPage(props));

    const note = screen.getByRole("heading", { level: 3, name: "On an iPhone?" });
    expect(screen.getByText("Example timeline").closest("figure")).toBeVisible();
    expect(screen.getByText("About: On an iPhone?")).toBeVisible();
    expect(note.closest("li")).toBeNull();
    expect(screen.getByText("Answer").closest("li")).not.toBeNull();
  });

  it("says below the app's screens that they show example data", async () => {
    const phone = (parts: ProductFeatureFieldsFragment[]) =>
      answer({
        partsCollection: {
          items: [
            chapter("Measure with a phone", "phone-app", parts, { caption: "Example screens" }),
          ],
        },
      });
    publicProduct.mockResolvedValue(
      phone([feature("Answer", { image: picture("question"), imageAlt: "A question" })]),
    );
    const { unmount } = renderPublic(await ProductPage(props));
    expect(screen.getByText("Example screens")).toBeVisible();
    unmount();

    publicProduct.mockResolvedValue(phone([feature("On an iPhone?", { anchor: "iphone" })]));
    renderPublic(await ProductPage(props));
    expect(screen.queryByText("Example screens")).not.toBeInTheDocument();
  });

  it("shows two sensor screens and each text once, in the editors' order", async () => {
    const parts = [
      feature("Follow the plants", { image: picture("days"), imageAlt: "A chart" }),
      feature("See what is online", {
        image: picture("devices"),
        imageAlt: "A device list",
        caption: "Example devices",
      }),
      feature("Bring your own device"),
    ];
    publicProduct.mockResolvedValue(
      answer({ partsCollection: { items: [chapter("Leave sensors", "sensors", parts)] } }),
    );
    renderPublic(await ProductPage(props));

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map(({ textContent }) => textContent)).toEqual(parts.map(({ title }) => title));
    expect(screen.getAllByRole("img", { name: "A chart" })).toHaveLength(1);
    expect(screen.getByText("Example devices").closest("figure")).toContainElement(
      screen.getByRole("img", { name: "A device list" }),
    );
    const online = screen.getByText("See what is online").closest("li");
    expect(within(online as HTMLElement).getByRole("img", { name: "A device list" })).toBeVisible();
  });

  it("gives every step its own picture without scripts", async () => {
    const markup = serverMarkup(await ProductPage(props));

    const steps = [...markup.querySelectorAll("#web-platform li")];
    expect(steps.map((step) => step.querySelector("img")?.alt)).toEqual(["A workbook", "A table"]);
    expect(steps.some((step) => step.className.includes("current"))).toBe(false);
  });

  it("shows the picture of the step that has reached the middle of the window", async () => {
    const { intersect } = stubIntersectionObserver();
    let scrolled = 0;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const step = this.closest("#web-platform li");
      const index = step ? [...(step.parentElement?.children ?? [])].indexOf(step) : 0;
      return new DOMRect(0, 200 + index * 700 - scrolled);
    });
    renderPublic(await ProductPage(props));
    const steps = [...document.querySelectorAll("#web-platform li")];
    const current = () => steps.findIndex((step) => step.className.includes("current"));
    expect(current()).toBe(0);

    // A jump past the last step, which is then no longer in the middle.
    scrolled = 5000;
    intersect(false);
    expect(current()).toBe(1);

    scrolled = 0;
    intersect(true);
    expect(current()).toBe(0);
  });

  it("explains an embargo, and sets an assistant's question apart from the text", async () => {
    renderPublic(await ProductPage(props));

    const sharing = document.getElementById("data-and-sharing");
    expect(sharing).toHaveTextContent(/Private.*up to 365 days.*Public.*from then on/);
    const assistants = document.getElementById("assistants");
    expect(assistants).toHaveTextContent(/It reads private data\..*Which tables are there\?/);
  });

  it("follows the drafts in draft mode", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    renderPublic(
      <ContentfulPreviewProvider locale="en-US" enableInspectorMode={false} enableLiveUpdates>
        {await ProductPage(props)}
      </ContentfulPreviewProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft title");
  });

  it.each([
    ["before the launch", () => publicHome.mockResolvedValue({})],
    ["without a page entry", () => publicProduct.mockResolvedValue(answer(null))],
    ["without a title", () => publicProduct.mockResolvedValue(answer({ title: " " }))],
  ])("does not exist %s", async (_when, arrange) => {
    arrange();
    await expect(ProductPage(props)).rejects.toThrow("not found");
    await expect(hasPublicProduct("en-US")).resolves.toBe(false);
    await expect(generateMetadata(props)).resolves.toEqual({});
  });

  it("stays up when Contentful cannot be read, and offers no link to it", async () => {
    publicProduct.mockRejectedValue(new Error("Contentful is down"));
    await expect(ProductPage(props)).rejects.toThrow("Contentful is down");
    await expect(hasPublicProduct("en-US")).resolves.toBe(false);
  });

  it("tells search engines its title and first paragraph", async () => {
    await expect(generateMetadata(props)).resolves.toMatchObject({
      title: "What you can do",
      description: "About: What you can do",
    });
  });
});
