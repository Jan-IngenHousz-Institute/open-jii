import {
  barleyPath,
  droughtPath,
  featuredTrials,
  paragraph,
  plotsFixture,
  polytunnelPath,
  richText,
} from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { render, screen, userEvent } from "@/test/test-utils";
import { INLINES } from "@contentful/rich-text-types";
import { describe, expect, it, vi } from "vitest";

import { createInstance, I18nextProvider } from "@repo/i18n/client";
import de from "@repo/i18n/locales/de-DE/publicSite.json";
import en from "@repo/i18n/locales/en-US/publicSite.json";
import nl from "@repo/i18n/locales/nl-NL/publicSite.json";

import { FeaturedExperiments } from "./featured-experiments";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const [barley, drought, polytunnel] = featuredTrials;
const tile = (url: string) => ({ ...barley, link: barley.link && { ...barley.link, url } });

describe("Featured experiments", () => {
  it.each([
    ["en-US", en],
    ["de-DE", de],
    ["nl-NL", nl],
  ] as const)("shows the heading and account requirement in %s", async (locale, publicSite) => {
    const i18n = createInstance();
    await i18n.init({ lng: locale, resources: { [locale]: { publicSite } } });
    render(
      <I18nextProvider i18n={i18n}>
        <FeaturedExperiments collection={{ items: featuredTrials }} locale={locale} />
      </I18nextProvider>,
    );
    expect(
      screen.getByRole("heading", { name: publicSite.plots.featuredExperiments }),
    ).toBeVisible();
    expect(screen.getByText(publicSite.plots.accountNeeded)).toBeVisible();
    expect(screen.getAllByRole("link")[0]).toHaveAttribute("href", `/${locale}${barleyPath}`);
  });

  it("hides the entire section when there are no usable entries", () => {
    const items = [
      null,
      { ...barley, title: "  " },
      { ...barley, link: null },
      ...[
        "https://example.com" + barleyPath,
        "/platform/experiments/new",
        "/login",
        "/en-US" + barleyPath,
        "/platform/experiments/",
        barleyPath + "/../new",
        barleyPath + "/%2e%2e/",
        "//example.com" + barleyPath,
      ].map(tile),
    ];
    const { container } = renderPublic(
      <FeaturedExperiments collection={{ items }} locale="en-US" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("drops only bad destinations and keeps the three draft destinations in editor order", () => {
    const potatoPath = "/platform/experiments/20010d0f-15d8-4741-b820-43e278c3cddf";
    const items = [
      barley,
      tile("/platform/experiments/foo"),
      tile(potatoPath),
      tile(barleyPath + "/typo/more"),
      tile(barleyPath + "/dashboards/abc-123"),
      polytunnel,
    ];
    renderPublic(<FeaturedExperiments collection={{ items }} locale="en-US" />);
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
      [barleyPath, potatoPath, polytunnelPath].map((path) => "/en-US" + path),
    );
  });

  it.each([1, 2, 3, 4, 5, 6, 7])("renders up to six complete tiles from %i entries", (count) => {
    const items = Array.from({ length: count }, (_, index) => ({
      ...featuredTrials[index % 3],
      ...tile(`/platform/experiments/81a85e53-7971-4e00-b531-a1ac043b61f${index}`),
      title: featuredTrials[index % 3].title,
      plot: ["barley-week", "barley-flash", "tomato-leaf-temperature"][index % 3],
    }));
    const section = serverMarkup(<FeaturedExperiments collection={{ items }} locale="en-US" />);
    expect(section.querySelectorAll("li")).toHaveLength(Math.min(6, count));
    expect(section.querySelectorAll("a, button, input")).toHaveLength(Math.min(6, count));
    expect(section.querySelectorAll("[role=img]")).toHaveLength(Math.min(6, count));
  });

  it("keeps the editor's order, with one tab stop per address and no nested links", async () => {
    const user = userEvent.setup();
    const text = richText(
      paragraph({
        nodeType: INLINES.HYPERLINK,
        data: { uri: "https://example.com" },
        content: [{ nodeType: "text", marks: [], value: "Trial details", data: {} }],
      }),
    );
    const items = [null, polytunnel, { ...barley, text }, tile(barleyPath + "/"), drought];
    renderPublic(<FeaturedExperiments collection={{ items }} locale="de-DE" />);
    expect(screen.getByText("You need a free account to open these experiments.")).toBeVisible();
    expect(screen.getByText("Trial details")).toBeVisible();
    expect(screen.getByText("Ambit Barley Nergena 2026")).toBeVisible();
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(
      [polytunnelPath, barleyPath, droughtPath].map((path) => "/de-DE" + path),
    );
    for (const link of links) {
      await user.tab();
      expect(link).toHaveFocus();
      expect(link.querySelector("h3")).toBeInTheDocument();
    }
  });

  it("shows pictures only when every tile has one, without scripts or extra controls", () => {
    const photo = { ...barley, image: plotsFixture.plotsImage, imageAlt: "Barley field" };
    const trial = { ...drought, plot: "barley-week" };
    const mixed = serverMarkup(
      <FeaturedExperiments collection={{ items: [photo, trial, polytunnel] }} locale="en-US" />,
    );
    expect(mixed.querySelector("img, [role=img]")).toBeNull();
    const all = serverMarkup(
      <FeaturedExperiments collection={{ items: [photo, trial] }} locale="en-US" />,
    );
    expect(all.querySelector("img")).toHaveAttribute("alt", "Barley field");
    expect(all.querySelector("[role=img]")).toBeTruthy();
    expect(all.querySelectorAll("a, button, input")).toHaveLength(2);
  });
});
