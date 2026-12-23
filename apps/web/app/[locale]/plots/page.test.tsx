import {
  featuredTrials,
  heroFixture,
  plotsFixture,
  sectionsFixture,
} from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { fireEvent, screen, userEvent, within } from "@/test/test-utils";
import { ContentfulLivePreview } from "@contentful/live-preview";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentfulPreviewProvider } from "~/components/cms/contentful/ctf-preview-provider";
import { getContentfulClients } from "~/lib/contentful";

import type { PublicPlotsFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import PlotsPage, { generateMetadata } from "./page";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.mock("~/components/cms/public-page", () => ({
  PublicPage: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const publicHome = vi.fn();
const publicPlots = vi.fn();
const publicPlotsDrafts = vi.fn();
const props = { params: Promise.resolve({ locale: "en-US" }) };

const launched = {
  pageHomeHeroCollection: { items: [heroFixture] },
  pageHomeFeaturesCollection: { items: [sectionsFixture] },
};
const answer = (fields: Partial<PublicPlotsFieldsFragment> = {}) => ({
  pageHomeFeaturesCollection: { items: [{ ...plotsFixture, ...fields }] },
});
const [flash, week, tomato] = plotsFixture.plotsCollection?.items ?? [];

const plot = (question: string | RegExp) => within(screen.getByRole("article", { name: question }));

beforeEach(() => {
  publicHome.mockReset().mockResolvedValue(launched);
  publicPlots.mockReset().mockResolvedValue(answer());
  publicPlotsDrafts.mockReset().mockResolvedValue(answer({ plotsTitle: "Draft plots" }));
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(notFound).mockImplementation(() => {
    throw new Error("not found");
  });
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicHome, publicPlots },
    previewClient: { publicHome, publicPlots: publicPlotsDrafts },
  } as never);
});

describe("Plots page", () => {
  it("shows the three plots at the addresses people share", async () => {
    renderPublic(await PlotsPage(props));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plots");
    expect(
      screen
        .getAllByRole("article")
        .map((article) => within(article).getByRole("heading", { level: 2 }).id),
    ).toEqual(["one-leaf-flash", "barley-midday-light", "tomato-leaf-temperature"]);
  });

  it("closes with a local sign-up link even when there are no featured experiments", async () => {
    publicPlots.mockResolvedValue(answer({ featuredExperimentsCollection: null }));
    renderPublic(await PlotsPage(props));
    expect(screen.getAllByRole("heading", { level: 2 }).at(-1)).toHaveTextContent(
      "Plot your own readings",
    );
    expect(screen.getByRole("link", { name: "Sign up for free" })).toHaveAttribute(
      "href",
      "/en-US/login",
    );
  });

  it("states where each plot comes from and what it cannot show", async () => {
    renderPublic(await PlotsPage(props));
    const facts = (question: string) =>
      plot(question)
        .getAllByRole("term")
        .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);

    expect(facts("What does a leaf do with light?")).toEqual([
      "Crop: Barley",
      "Instrument: Ambit, a sensor that stays on the leaf",
      "Recording: One recorded flash on one leaf",
      "Date: 28 September 2026, 13:00",
      "Source: Ambit Barley Nergena 2026",
      expect.stringMatching(/^What this plot cannot show: This trace comes from one leaf/),
    ]);
    expect(facts("Do leaves use less of the light at midday?")).toEqual(
      expect.arrayContaining([
        "Sensors: 762 to 801 in each hour",
        "Flashes in this plot: 447,544",
        "Dates: 26 September to 3 October 2026",
      ]),
    );
    expect(facts("How did leaf temperature differ between watering groups?")).toEqual(
      expect.arrayContaining([
        "Plants: 12 watered, 11 drought",
        "Dates: 21 July, 22 July, and 28 July 2022",
      ]),
    );
  });

  it("links each plot to its experiment and to the guide for that chart", async () => {
    renderPublic(await PlotsPage(props));
    for (const article of screen.getAllByRole("article")) {
      const [copy, experiment] = within(article).getAllByRole("link");
      expect(copy).toHaveAccessibleName("Copy link to this plot");
      expect(experiment).toHaveAccessibleName("View the experiment (free account needed)");
      expect(copy.parentElement).toBe(experiment.parentElement);
    }
    const experiments = screen
      .getAllByRole("link", { name: "View the experiment (free account needed)" })
      .map((link) => link.getAttribute("href"));
    expect(experiments).toEqual([
      "/en-US/platform/experiments/81a85e53-7971-4e00-b531-a1ac043b61f3",
      "/en-US/platform/experiments/81a85e53-7971-4e00-b531-a1ac043b61f3",
      "/en-US/platform/experiments/e0acb807-5a1a-4f35-8902-a1d8629d4cc9",
    ]);
    expect(screen.getByRole("link", { name: "How to split a chart into panels" })).toHaveAttribute(
      "href",
      "https://docs.openjii.org/guide/data-analysis/viewing-data#split-a-chart-into-panels",
    );
  });

  it("copies the address of a plot, and shows it when the browser refuses", async () => {
    const user = userEvent.setup();
    renderPublic(await PlotsPage(props));
    const copyLink = plot(/leaf temperature/).getByRole("link", { name: "Copy link to this plot" });
    const writeText = vi.spyOn(navigator.clipboard, "writeText");

    writeText.mockRejectedValueOnce(new Error("Not allowed"));
    await user.click(copyLink);
    expect(window.location.hash).toBe("#tomato-leaf-temperature");
    expect(plot(/leaf temperature/).getByRole("status")).toBeEmptyDOMElement();

    await user.click(copyLink);
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringMatching(/^http.*#tomato-leaf-temperature$/),
    );
    expect(plot(/leaf temperature/).getByRole("status")).toHaveTextContent("Link copied");
    window.location.hash = "";
  });

  it("has every chart, the hourly readings and the words without scripts", async () => {
    const page = serverMarkup(await PlotsPage(props));
    expect(page.querySelectorAll("[role=img]")).toHaveLength(4);
    expect(page.querySelectorAll("#hourly-readings tbody tr")).toHaveLength(104);
    expect(page.textContent).toContain("used an estimated 53% of the light");
    expect(page.textContent).not.toMatch(/[{}]/);
  });

  it("copes with empty fields, unpublished entries and a chart chosen twice", async () => {
    const bare = { text: null, link: null, caption: null, limits: null };
    publicPlots.mockResolvedValue(
      answer({
        plotsTitle: null,
        plotsIntro: null,
        plotsCollection: {
          items: [
            null,
            { ...flash, title: null },
            { ...week, plot: "unknown" },
            { ...tomato, ...bare },
            { ...tomato, title: "The same chart again" },
          ] as never,
        },
      }),
    );
    renderPublic(await PlotsPage(props));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plots");
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.queryByText("What this plot cannot show")).not.toBeInTheDocument();
  });

  describe("the opening", () => {
    const allDays = () => screen.queryByRole("link", { name: "See all eight days" });
    const day = () => screen.queryByRole("img", { name: /in barley on 28 September 2026/ });

    it("leads from one day to the eight-day plot under it", async () => {
      renderPublic(await PlotsPage(props));
      expect(day()).toBeVisible();
      const target = allDays()?.getAttribute("href") ?? "";
      expect(document.querySelector(target)).toHaveTextContent(
        "Do leaves use less of the light at midday?",
      );
    });

    it.each([
      ["was removed", [flash, tomato]],
      ["is unpublished", [flash, null, tomato]],
      ["has no title", [flash, { ...week, title: null }, tomato]],
    ])("shows no day and no link when the eight-day plot %s", async (_reason, items) => {
      publicPlots.mockResolvedValue(answer({ plotsCollection: { items: items as never } }));
      renderPublic(await PlotsPage(props));
      expect(screen.getAllByRole("article")).toHaveLength(2);
      expect(screen.getByRole("img", { name: /^Two researchers kneel/ })).toBeVisible();
      expect(day()).not.toBeInTheDocument();
      expect(allDays()).not.toBeInTheDocument();
    });

    it.each([
      ["no photo is chosen", null],
      ["the photo has no file", { ...plotsFixture.plotsImage, url: null }],
    ])("keeps the introduction and day preview when %s", async (_reason, plotsImage) => {
      publicPlots.mockResolvedValue(answer({ plotsImage } as never));
      renderPublic(await PlotsPage(props));
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plots");
      expect(screen.getByText(/^Explore measurements from public/)).toBeVisible();
      expect(screen.queryByRole("img", { name: /^Two researchers kneel/ })).toBeNull();
      expect(day()).toBeVisible();
      expect(allDays()).toBeVisible();
      expect(screen.getAllByRole("article")).toHaveLength(3);
    });

    it("describes the photo with the asset's own text when the entry has none", async () => {
      const plotsImage = { ...plotsFixture.plotsImage, description: "A field in May" };
      publicPlots.mockResolvedValue(answer({ plotsImage, plotsImageAlt: null } as never));
      renderPublic(await PlotsPage(props));
      expect(screen.getByRole("img", { name: "A field in May" })).toBeVisible();
    });

    it("keeps the introduction and day preview when the photo cannot load", async () => {
      renderPublic(await PlotsPage(props));
      fireEvent.error(screen.getByRole("img", { name: /^Two researchers kneel/ }));
      expect(screen.queryByRole("img", { name: /^Two researchers kneel/ })).toBeNull();
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plots");
      expect(screen.getByText(/^Explore measurements from public/)).toBeVisible();
      expect(day()).toBeVisible();
      expect(allDays()).toBeVisible();
    });
  });

  it("does not exist before the launch or without a plot", async () => {
    publicPlots.mockResolvedValue(
      answer({ featuredExperimentsCollection: { items: featuredTrials } }),
    );
    publicHome.mockResolvedValue({ ...launched, pageHomeHeroCollection: { items: [] } });
    await expect(PlotsPage(props)).rejects.toThrow("not found");
    expect(await generateMetadata(props)).toEqual({});

    publicHome.mockResolvedValue(launched);
    publicPlots.mockResolvedValue(answer({ plotsCollection: { items: [] } }));
    await expect(PlotsPage(props)).rejects.toThrow("not found");
  });

  it("returns not found before launch without reading plots, even when the plots query would fail", async () => {
    publicHome.mockResolvedValue({ ...launched, pageHomeHeroCollection: { items: [] } });
    publicPlots.mockRejectedValue(new Error("Plots unavailable"));
    await expect(PlotsPage(props)).rejects.toThrow("not found");
    expect(publicPlots).not.toHaveBeenCalled();
  });

  it("fails regeneration if the home launch check cannot be read", async () => {
    publicHome.mockRejectedValue(new Error("Home unavailable"));
    await expect(PlotsPage(props)).rejects.toThrow("Home unavailable");
    expect(publicPlots).not.toHaveBeenCalled();
  });

  it("fails rather than turning into 'not found' when Contentful cannot be read", async () => {
    publicPlots.mockRejectedValue(new Error("Contentful 500"));
    await expect(PlotsPage(props)).rejects.toThrow("Contentful 500");
  });

  it("shows drafts in draft mode", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    renderPublic(
      <ContentfulPreviewProvider locale="en-US" enableInspectorMode={false} enableLiveUpdates>
        {await PlotsPage(props)}
      </ContentfulPreviewProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft plots");
  });

  it("follows an editor's changes to the title, introduction and photo", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    const subscribe = vi.spyOn(ContentfulLivePreview, "subscribe");
    renderPublic(
      <ContentfulPreviewProvider locale="en-US" enableInspectorMode={false} enableLiveUpdates>
        {await PlotsPage(props)}
      </ContentfulPreviewProvider>,
    );
    const shown = subscribe.mock.calls[0][1] as unknown as {
      data: PublicPlotsFieldsFragment;
      callback: (data: PublicPlotsFieldsFragment) => void;
    };
    const edit = (fields: Partial<PublicPlotsFieldsFragment>) =>
      shown.callback({ ...shown.data, ...fields });
    const photo = { ...plotsFixture.plotsImage, url: "https://images.ctfassets.net/new.jpg" };

    edit({ featuredExperimentsCollection: { items: featuredTrials } });
    const section = await screen.findByRole("region", { name: "Featured experiments" });
    expect(within(section).getAllByRole("link")).toHaveLength(3);

    edit({ plotsTitle: "Field plots", plotsIntro: "Three questions.", plotsImage: null });
    expect(await screen.findByRole("heading", { level: 1, name: "Field plots" })).toBeVisible();
    expect(screen.getByText("Three questions.")).toBeVisible();
    expect(section).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /^Two researchers kneel/ })).toBeNull();

    edit({});
    fireEvent.error(await screen.findByRole("img", { name: /^Two researchers kneel/ }));
    expect(screen.queryByRole("img", { name: /^Two researchers kneel/ })).toBeNull();

    edit({ plotsImage: photo as never, plotsImageAlt: "Another field" });
    expect(await screen.findByRole("img", { name: "Another field" })).toHaveAttribute(
      "src",
      expect.stringContaining("new.jpg"),
    );
  });

  it("has a title and description of its own", async () => {
    expect(await generateMetadata(props)).toEqual({
      title: "Plots",
      description: "Explore measurements from public openJII experiments, one question at a time.",
    });

    const seo = { pageTitle: "Plots from the field", pageDescription: "Three questions" };
    publicPlots.mockResolvedValue(
      answer({ plotsSeo: { ...seo, noindex: true, nofollow: false } as never }),
    );
    expect(await generateMetadata(props)).toEqual({
      title: "Plots from the field",
      description: "Three questions",
      robots: { index: false, follow: true },
    });
  });
});
