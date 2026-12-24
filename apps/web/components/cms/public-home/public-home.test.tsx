import { unknownPlaceholders } from "@/lib/public-plots/fill-placeholders";
import {
  heroFixture,
  homeProductFixture,
  paragraph,
  partnersFixture,
  richText,
  sectionsFixture,
} from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { screen, within } from "@/test/test-utils";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PublicMetricsResponse } from "@repo/api/domains/metrics/metrics.schema";
import dePublicSite from "@repo/i18n/locales/de-DE/publicSite.json";
import enPublicSite from "@repo/i18n/locales/en-US/publicSite.json";
import nlPublicSite from "@repo/i18n/locales/nl-NL/publicSite.json";

import { AssistantTeaser } from "./assistant-teaser";
import { FeaturedPlot } from "./featured-plot";
import { InstituteSection } from "./institute-section";
import { LiveNumbers } from "./live-numbers";
import { PublicHome } from "./public-home";
import type { PublicFeature, PublicHero, PublicHomeProduct, PublicHomeSections } from "./types";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const LOCALE = "en-US";
const metrics: PublicMetricsResponse = {
  hero: { totalMeasurements: 59_812_345, totalVolumeBytes: 1, timezonesSpanned: 1 },
  community: {
    measurements30d: 1,
    activeExperiments30d: 47,
    contributors30d: 1,
    devices30d: 382,
    institutions30d: 1,
  },
  liveness: null,
  activity: [],
  hourly: [],
  families: [],
  derivedParameter: null,
  sensorParameter: null,
  captions: [],
  computedAt: "2026-12-22T10:01:00Z",
};

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("The fixture lacks this entry");
  return value;
}
const featuredPlot = required(sectionsFixture.featuredPlot);
const assistantTeaser = required(sectionsFixture.assistantTeaser);
const institute = required(sectionsFixture.institute);
const workSections = required(sectionsFixture.sectionsCollection);

/** The entry with one field, or all of them, cleared as an editor or a missing publish leaves it. */
const without = <T extends object>(entry: T, ...fields: (keyof T)[]): T => ({
  ...entry,
  ...Object.fromEntries(fields.map((field) => [field, null])),
});
const fieldsOf = <T extends object>(entry: T) =>
  (Object.keys(entry) as (keyof T)[]).filter((field) => field !== "sys");
const hasBrokenPart = (page: HTMLElement) =>
  /undefined|null|NaN|[{}]/.test(page.textContent) ||
  [...page.querySelectorAll("h1, h2, h3, a, li, section, figure")].some(
    (part) => !part.textContent.trim() && !part.querySelector("img, canvas"),
  );

function Home({
  hero = heroFixture,
  sections = sectionsFixture,
  product = homeProductFixture,
  hasAssistant = true,
}: {
  hero?: PublicHero | null;
  sections?: PublicHomeSections | null;
  product?: PublicHomeProduct | null;
  hasAssistant?: boolean;
}) {
  return (
    <PublicHome
      hero={hero}
      sections={sections}
      product={product}
      partners={partnersFixture}
      numbers={<LiveNumbers metrics={metrics} locale={LOCALE} />}
      locale={LOCALE}
      hasAssistant={hasAssistant}
    />
  );
}

describe("PublicHome", () => {
  it("shows every section in order, with one main heading", () => {
    renderPublic(<Home />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "Plan it on the web, measure with your phone",
      "Set up the measurement once",
      "Keep measuring without a signal",
      "Look at the data the same day",
      "Decide who sees it, and when",
      "The platform in numbers",
      "Do leaves use less of the light at midday?",
      "Instruments, files and code it works with",
      "Ask about your experiment",
      "Experiments you can open",
      "Start with one experiment",
      "Jan IngenHousz Institute",
    ]);
  });

  it("stands without the product's sections while they cannot be read", () => {
    const page = serverMarkup(<Home product={null} />);
    expect(hasBrokenPart(page)).toBe(false);
    expect([...page.querySelectorAll("h2")].map((node) => node.textContent)).toEqual([
      "Measure",
      "Analyze",
      "Share",
      "The platform in numbers",
      "Do leaves use less of the light at midday?",
      "Ask about your experiment",
      "Jan IngenHousz Institute",
    ]);
  });

  it("reads whole without scripts, with its numbers filled in", () => {
    const page = serverMarkup(<Home />);
    expect(hasBrokenPart(page)).toBe(false);
    expect(page.textContent).toContain("Collect and compare photosynthesis data");
    expect(page.textContent).toContain("Each hour is the mean of about 800 sensors.");
  });

  it("keeps the addresses other pages link to", () => {
    const page = serverMarkup(<Home />);
    expect(page.querySelector("#about-jii")).not.toBeNull();
    expect(page.querySelector("#measure")).toHaveTextContent("Keep measuring without a signal");
  });

  it("leaves out the assistant section while there is no page for it to lead to", () => {
    renderPublic(<Home hasAssistant={false} />);
    expect(screen.queryByText("Ask about your experiment")).not.toBeInTheDocument();
    expect(document.querySelector('a[href$="/assistant"]')).toBeNull();
  });

  it("is empty but for the figures while no entry is published", () => {
    const page = serverMarkup(
      <PublicHome hero={null} sections={null} partners={null} numbers={null} locale={LOCALE} />,
    );
    expect(page).toBeEmptyDOMElement();
  });

  it.each(fieldsOf(heroFixture))(
    "shows nothing broken while the opening's %s is empty",
    (field) => {
      const page = serverMarkup(<Home hero={without(heroFixture, field)} />);
      expect(hasBrokenPart(page)).toBe(false);
      expect(page.querySelector("#about-jii")).not.toBeNull();
    },
  );

  it.each(fieldsOf(sectionsFixture))("shows nothing broken while %s is empty", (field) => {
    const page = serverMarkup(<Home sections={without(sectionsFixture, field)} />);
    expect(hasBrokenPart(page)).toBe(false);
    expect(page.querySelector("h1")).not.toBeNull();
  });

  it.each(fieldsOf(featuredPlot))(
    "shows nothing broken while every entry lacks its %s",
    (field) => {
      const clear = (entry: PublicFeature | null) => entry && without(entry, field);
      const page = serverMarkup(
        <Home
          sections={{
            ...sectionsFixture,
            sectionsCollection: { items: workSections.items.map(clear) },
            featuredPlot: clear(featuredPlot),
            assistantTeaser: clear(assistantTeaser),
            institute: clear(institute),
          }}
        />,
      );
      expect(hasBrokenPart(page)).toBe(false);
    },
  );
});

describe("FieldHero", () => {
  it("opens with the headline, the sign-up button and the setup link over the barley field", () => {
    renderPublic(<Home />);
    const hero = screen.getByRole("heading", { level: 1 }).closest("section");
    if (!hero) throw new Error("No section");
    expect(within(hero).getByRole("img", { name: /^Sunlight over a path/ })).toBeVisible();
    expect(
      within(hero)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Sign up for free", "/en-US/login"],
      ["Check instruments and offline setup", "/en-US#measure"],
    ]);
  });

  it("shows a real noon picture, reading and editorial note without scripts", () => {
    const page = serverMarkup(<Home />);
    expect(page.querySelector("picture img")).toHaveAttribute("fetchpriority", "high");
    expect(page.querySelector("picture source")?.getAttribute("srcset")).toContain("1200-m");
    expect(page.textContent).toContain("Photosystem II used about 49%");
    expect(page.textContent).toContain("Measured at 12:00 on 28\u00a0September\u00a02026.");
    expect(page.textContent).toContain(heroFixture.openingText);
    expect(page.querySelector('input[type="range"]')).toBeNull();
  });
  it.each(["An editor's description", null])(
    "uses a chosen photo and its alternative text (%s)",
    (alt) => {
      const photo = {
        ...required(required(workSections.items[0]).image),
        description: "Field photo",
      };
      const page = serverMarkup(
        <Home hero={{ ...heroFixture, openingPhoto: photo, openingPhotoAlt: alt }} />,
      );
      const section = page.querySelector("h1")?.closest("section");
      expect(section?.querySelector("img")).toHaveAttribute("alt", alt ?? photo.description);
      expect(section?.textContent).toContain(heroFixture.intro);
      expect(section?.textContent).not.toContain(heroFixture.openingText);
      expect(section?.querySelectorAll("a")).toHaveLength(2);
      expect(section?.querySelector("canvas")).toBeNull();
    },
  );
});

describe("the approved copy", () => {
  const strings = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  };

  it("names only placeholders that can be filled", () => {
    const all = strings([heroFixture, sectionsFixture, homeProductFixture]);
    expect(all.some((text) => text.includes("{"))).toBe(true);
    expect(all.flatMap(unknownPlaceholders)).toEqual([]);
  });
});

describe("the product sections", () => {
  const show = (
    product: PublicHomeProduct | null,
    props: Partial<ComponentProps<typeof PublicHome>> = {},
  ) =>
    serverMarkup(
      <PublicHome
        hero={null}
        sections={sectionsFixture}
        product={product}
        partners={null}
        numbers={null}
        locale={LOCALE}
        {...props}
      />,
    );
  const linkIn = (page: HTMLElement, text: string) =>
    [...page.querySelectorAll("a")].find((link) => link.textContent === text) ?? null;

  it.each([true, false])("leads to the Product page only while there is one: %s", (has) => {
    const page = show(homeProductFixture, { hasProductPage: has });
    expect(
      ["See the product", "All the facts", "What works with an iPhone"].map(
        (text) => linkIn(page, text)?.getAttribute("href") ?? null,
      ),
    ).toEqual(
      has
        ? ["/en-US/product", "/en-US/product#facts", "/en-US/product#phone-app"]
        : [null, null, null],
    );
  });

  it("shows a screen for each theme and for phones, all with the same description", () => {
    const alt = homeProductFixture.product?.imageAlt;
    const pictures = [...show(homeProductFixture).querySelectorAll(`img[alt="${alt}"]`)];
    const nameIn = (picture: Element) =>
      /dashboard-([a-z-]+)\.png/.exec(picture.getAttribute("src") ?? "")?.[1];
    expect(pictures.map(nameIn)).toEqual(["light", "dark", "light-crop", "dark-crop"]);
  });

  it("keeps the links of the tiles it replaced", () => {
    const page = show(homeProductFixture, { availablePlots: ["tomato-leaf-temperature"] });
    expect(
      ["Prepare for the field", "See real plots", "How sharing works"].map((text) =>
        linkIn(page, text)?.getAttribute("href"),
      ),
    ).toEqual([
      "https://docs.openjii.org/guide/measuring/taking-measurements",
      "/en-US/plots#tomato-leaf-temperature",
      "https://docs.openjii.org/guide/sharing/visibility-embargo",
    ]);
  });

  it.each([
    { availablePlots: ["barley-week"], href: "/en-US/plots" },
    { availablePlots: [], href: null },
  ] as const)(
    "leads to the plots only when they are published: $availablePlots",
    ({ availablePlots, href }) => {
      const link = linkIn(show(homeProductFixture, { availablePlots }), "See real plots");
      expect(link?.getAttribute("href") ?? null).toBe(href);
    },
  );

  it("puts #measure on the step an editor chose, or else on the first", () => {
    const steps = required(homeProductFixture.sectionsCollection);
    const measure = (product: PublicHomeProduct) => {
      const places = show(product).querySelectorAll("#measure");
      expect(places).toHaveLength(1);
      return places[0].querySelector("h2")?.textContent;
    };
    expect(measure(homeProductFixture)).toBe("Keep measuring without a signal");
    const withoutAnchors = {
      items: steps.items.map((step) => step && without(step, "anchor")),
    };
    expect(measure({ ...homeProductFixture, sectionsCollection: withoutAnchors })).toBe(
      "Set up the measurement once",
    );

    const withOtherAnchor = {
      items: steps.items.map((step, index) => step && { ...step, anchor: index ? null : "set-up" }),
    };
    const product = { ...homeProductFixture, sectionsCollection: withOtherAnchor };
    expect(measure(product)).toBe("Set up the measurement once");
    expect(show(product).querySelector("#set-up h2")).toHaveTextContent(
      "Set up the measurement once",
    );
  });

  it("asks Contentful for a smaller copy of a very large photo", () => {
    const steps = required(homeProductFixture.sectionsCollection).items;
    const image = { ...required(steps[1]?.image), width: 6000, height: 4000 };
    const page = show({
      ...homeProductFixture,
      sectionsCollection: { items: [steps[0], { ...required(steps[1]), image }] },
    });
    const src = page.querySelector('img[alt^="Hands"]')?.getAttribute("src") ?? "";
    expect(decodeURIComponent(src)).toContain("?w=4000");
  });

  it("says below a chart where and when it was recorded", () => {
    const steps = required(homeProductFixture.sectionsCollection).items;
    const measure = required(steps[1]);
    const chart = required(required(measure.partsCollection).items[0]);
    const caption = "At Uluru, Australia. Times are in UTC.";
    const sensors = {
      ...measure,
      sys: { ...measure.sys, id: "walk-sensors" },
      anchor: null,
      partsCollection: { ...measure.partsCollection, items: [{ ...chart, caption }] },
    };
    const page = show({
      ...homeProductFixture,
      sectionsCollection: { items: [steps[0], measure, sensors] },
    });

    expect(page.textContent).toContain(caption);
  });

  it("starts with numbered steps, and answers each question when it is opened", () => {
    const page = show(homeProductFixture);
    expect(page.querySelectorAll("ol > li")).toHaveLength(2);
    const questions = [...page.querySelectorAll("details")];
    expect(questions.map((entry) => entry.querySelector("summary")?.textContent)).toEqual([
      "Is there an iPhone app?",
      "Does it work without a signal?",
    ]);
    expect(questions.every((entry) => !entry.open)).toBe(true);
    expect(questions[0]).toHaveTextContent("You can still open the web platform.");
  });

  it.each(fieldsOf(homeProductFixture))("shows nothing broken while %s is empty", (field) => {
    expect(hasBrokenPart(show(without(homeProductFixture, field)))).toBe(false);
  });

  it.each(fieldsOf(required(homeProductFixture.product)))(
    "shows nothing broken while every entry lacks its %s",
    (field) => {
      const clear = <T extends object>(entry: T | null) =>
        entry && without(entry, field as unknown as keyof T);
      const page = show({
        ...homeProductFixture,
        product: clear(homeProductFixture.product),
        sectionsCollection: {
          items: required(homeProductFixture.sectionsCollection).items.map(clear),
        },
        worksWith: clear(homeProductFixture.worksWith),
        start: clear(homeProductFixture.start),
      });
      expect(hasBrokenPart(page)).toBe(false);
    },
  );
});

describe("FeaturedPlot", () => {
  it.each([
    { availablePlots: [], allPlots: false },
    { availablePlots: ["tomato-leaf-temperature"], allPlots: true },
  ] as const)(
    "hides missing plot targets for $availablePlots while keeping the experiment",
    ({ availablePlots, allPlots }) => {
      renderPublic(
        <PublicHome
          hero={null}
          sections={sectionsFixture}
          partners={null}
          numbers={null}
          locale={LOCALE}
          availablePlots={availablePlots}
        />,
      );
      expect.soft(screen.queryByRole("link", { name: "Hourly readings" })).toBeNull();
      expect(screen.queryAllByRole("link", { name: "See all plots" })).toHaveLength(
        allPlots ? 1 : 0,
      );
      expect(
        screen.getByRole("link", { name: "View the experiment (free account needed)" }),
      ).toBeVisible();
    },
  );

  it("links to the experiment behind the plot and to all plots", () => {
    renderPublic(
      <FeaturedPlot plot={featuredPlot} locale={LOCALE} availablePlots={["barley-week"]} />,
    );
    expect(
      screen.getByRole("link", { name: "View the experiment (free account needed)" }),
    ).toHaveAttribute("href", expect.stringMatching(/^\/en-US\/platform\/experiments\/[\w-]{36}$/));
    expect(screen.getByRole("link", { name: "See all plots" })).toHaveAttribute(
      "href",
      "/en-US/plots",
    );
    expect(screen.getByRole("link", { name: "Hourly readings" })).toHaveAttribute(
      "href",
      "/en-US/plots#hourly-readings",
    );
  });

  it.each([
    ["barley-flash", /^Fluorescence of one barley leaf/],
    ["tomato-leaf-temperature", /^Leaf temperature minus air/],
  ])("draws %s when the entry asks for it", (plot, name) => {
    renderPublic(<FeaturedPlot plot={{ ...featuredPlot, plot }} locale={LOCALE} />);
    expect(screen.getByRole("img", { name })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Hourly readings" })).toBeNull();
  });

  it("shows nothing for a plot this version of the site does not know", () => {
    const page = serverMarkup(
      <FeaturedPlot plot={{ ...featuredPlot, plot: "maize-roots" }} locale={LOCALE} />,
    );
    expect(page).toBeEmptyDOMElement();
  });
});

describe("AssistantTeaser", () => {
  const question = /Which tables in this experiment/;

  it("sets the question apart from the text", () => {
    renderPublic(<AssistantTeaser teaser={assistantTeaser} locale={LOCALE} />);
    const large = screen.getByText(question).parentElement;
    expect(large).not.toHaveTextContent("Ask your assistant without");
  });

  it("shows the text alone, in one column, when the entry has no quote", () => {
    const text = richText(paragraph("Ask your assistant."));
    const page = serverMarkup(
      <AssistantTeaser teaser={{ ...assistantTeaser, text }} locale={LOCALE} />,
    );
    const grid = page.querySelector("h2")?.parentElement;
    expect(grid?.children).toHaveLength(2);
    expect(grid?.className).not.toContain("7fr");
    expect(page).toHaveTextContent("Ask your assistant.");
  });
});

describe("LiveNumbers", () => {
  const live: PublicMetricsResponse = {
    ...metrics,
    hero: {
      totalMeasurements: 60_055_000,
      totalVolumeBytes: 126_600_000_000,
      timezonesSpanned: 30,
    },
    liveness: { measurements24h: 287_107, lastMeasurementAt: "2026-12-22T10:00:00Z" },
    families: [
      { family: "Ambyte", measurements: 59_000_000 },
      { family: "unattributed", measurements: 440_000 },
    ],
  };
  const text = (value: PublicMetricsResponse | null) =>
    serverMarkup(<LiveNumbers metrics={value} locale={LOCALE} />).textContent;

  it("leads with the last 24 hours, then the total and the month", () => {
    const shown = text(live);
    expect(shown).toContain("287,107 measurements in the last 24 hours");
    expect(shown).toContain("60.06M measurements, 126.6 GB");
    expect(shown).toContain("47 experiments");
    // How the readings split between instruments is not shown here.
    expect(shown).not.toContain("Ambyte");
  });

  it("holds the chart's place out of sight until its buttons work", () => {
    const active = {
      ...live,
      activity: ["2026-12-21", "2026-12-22"].map((date) => ({
        date,
        measurements: 20,
        cumulativeMeasurements: 1_000,
        volumeBytes: 1,
      })),
    };
    const page = serverMarkup(<LiveNumbers metrics={active} locale={LOCALE} />);
    const place = page.querySelector(".invisible");
    expect(place?.querySelectorAll("button")).toHaveLength(2);
    place?.remove();
    expect(page.querySelector("button")).toBeNull();
    expect(page).not.toHaveTextContent("loadingChart");
    expect(page).toHaveTextContent("60.06M measurements");

    renderPublic(<LiveNumbers metrics={active} locale={LOCALE} />);
    for (const button of screen.getAllByRole("button")) {
      expect(button.closest(".invisible")).toBeNull();
    }
  });

  it("says what is counted", () => {
    expect(text(live)).toContain("in public and private experiments");
  });

  it("claims no recent readings when there were none", () => {
    expect(text({ ...live, liveness: null })).not.toContain("24 hours");
  });

  it("shows nothing when the figures cannot be read", () => {
    expect(text(null)).toBe("");
    expect(text({ ...live, hero: null, community: null })).toBe("");
  });
});

describe("InstituteSection", () => {
  it("shows the photo above the text, and only the text when there is none", () => {
    const show = (entry: PublicFeature) =>
      serverMarkup(<InstituteSection institute={entry} partners={null} locale={LOCALE} />);
    expect(show(institute).querySelector("figure img")).not.toBeNull();
    expect(show(without(institute, "image")).querySelector("figure")).toBeNull();
  });

  it("shows the partners' logos as links, and leaves out one without a picture", () => {
    const [first, ...others] = partnersFixture.partnersCollection?.items ?? [];
    renderPublic(
      <InstituteSection
        institute={without(institute, "image")}
        partners={{ partnersCollection: { items: [without(required(first), "logo"), ...others] } }}
        locale={LOCALE}
      />,
    );
    const section = document.getElementById("about-jii");
    if (!section) throw new Error("No section");
    expect(within(section).getAllByRole("img")).toHaveLength(others.length);
  });
});

describe("a partner's logo", () => {
  const show = (partner: {
    title?: string;
    description?: string;
    subtitle?: string;
    url?: string;
  }) => {
    const first = required(partnersFixture.partnersCollection?.items[0]);
    const {
      title = null,
      description = null,
      subtitle = null,
      url = "https://example.org/",
    } = partner;
    const logo = { ...required(first.logo), title, description };
    return serverMarkup(
      <InstituteSection
        institute={institute}
        partners={{ partnersCollection: { items: [{ ...first, subtitle, url, logo }] } }}
        locale={LOCALE}
      />,
    );
  };
  const logoLink = (page: HTMLElement) => page.querySelector("a:has(img)");

  it.each([
    { title: "Title", description: "Description", subtitle: "Subtitle" },
    { description: "Title", subtitle: "Subtitle" },
    { title: " ", subtitle: "Title" },
  ])("takes its name from the first field that has one: %j", (partner) => {
    expect(logoLink(show(partner))?.querySelector("img")).toHaveAttribute("alt", "Title");
  });

  it("is no link while nothing names it or its address cannot be used", () => {
    for (const page of [show({}), show({ title: "Title", url: "javascript:alert(1)" })]) {
      expect(logoLink(page)).toBeNull();
      expect(page.querySelector('img[src*="JII_logo"]')).not.toBeNull();
    }
  });
});

describe("the site's own words", () => {
  const flatten = (value: object, path = ""): [string, string][] =>
    Object.entries(value).flatMap(([key, entry]: [string, string | object]) =>
      typeof entry === "string" ? [[`${path}${key}`, entry]] : flatten(entry, `${path}${key}.`),
    );
  const slots = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  const english = flatten(enPublicSite);

  // nl-NL is switched off and still maintained.
  it.each([
    ["de-DE", dePublicSite],
    ["nl-NL", nlPublicSite],
  ])("exist in %s with the same values in them", (_locale, bundle) => {
    const translated = Object.fromEntries(flatten(bundle));
    expect(Object.keys(translated).sort()).toEqual(english.map(([key]) => key).sort());
    for (const [key, text] of english) {
      expect(translated[key], key).toMatch(/\S/);
      expect(slots(translated[key]), key).toEqual(slots(text));
    }
  });
});
