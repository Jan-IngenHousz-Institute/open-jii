import type { Block, Document, Inline, Text } from "@contentful/rich-text-types";
import { BLOCKS, MARKS } from "@contentful/rich-text-types";
import type {
  ProductFeature,
  PublicFeature,
  PublicHero,
  PublicHomeProduct,
  PublicHomeSections,
  PublicPartners,
} from "~/components/cms/public-home/types";

import type {
  ButtonFieldsFragment,
  ImageFieldsFragment,
  PublicAssistantFieldsFragment,
  PublicPlotsFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";

// The approved English copy, one object per Contentful entry. Tests read it; no page does.

const entry = (id: string) => ({ id, publishedAt: null, environmentId: "master" });

const text = (value: string): Text => ({ nodeType: "text", value, marks: [], data: {} });
export const bold = (value: string): Text => ({ ...text(value), marks: [{ type: MARKS.BOLD }] });
const block = (nodeType: BLOCKS, content: (Block | Inline | Text)[]): Block => ({
  nodeType,
  data: {},
  content,
});
export const paragraph = (...parts: (string | Inline | Text)[]) =>
  block(
    BLOCKS.PARAGRAPH,
    parts.map((part) => (typeof part === "string" ? text(part) : part)),
  );
export const quote = (value: string) => block(BLOCKS.QUOTE, [paragraph(value)]);
export const richText = (...content: Block[]) => ({
  json: { nodeType: BLOCKS.DOCUMENT, data: {}, content } as Document,
});

const button = (id: string, label: string, url: string): ButtonFieldsFragment => ({
  __typename: "ComponentButton",
  sys: entry(id),
  label,
  url,
});

const asset = (
  id: string,
  path: string,
  title: string,
  width: number,
  height: number,
): ImageFieldsFragment => ({
  __typename: "Asset",
  sys: { id },
  title,
  description: null,
  width,
  height,
  url: `https://images.ctfassets.net/9h8woqnnje85/${path}`,
  contentType: null,
});

const feature = (id: string, fields: Partial<PublicFeature>): PublicFeature => ({
  __typename: "ComponentFeature",
  sys: { id },
  title: null,
  subtitle: null,
  text: null,
  image: null,
  imageAlt: null,
  imageFocus: null,
  link: null,
  plot: null,
  caption: null,
  limits: null,
  ...fields,
});

export const heroFixture: PublicHero = {
  sys: { id: "home-hero" },
  headline: "Collect and compare photosynthesis data",
  intro:
    "openJII is free and open source. Take handheld readings with the Android app or connect continuous sensors, then plot and export your data.",
  primaryButton: button("sign-up", "Sign up for free", "/login"),
  setupLink: button("setup", "Check instruments and offline setup", "/#measure"),
  openingText: "Light and yield of barley, recorded on 28 September 2026.",
  openingPlaysByItself: true,
  openingPhoto: null,
  openingPhotoAlt: null,
};

export const sectionsFixture: PublicHomeSections = {
  __typename: "PageHomeFeatures",
  sys: { id: "home-features" },
  sectionsCollection: {
    items: [
      feature("measure", {
        title: "Measure",
        text: richText(
          paragraph(
            "Take MultispeQ readings with the Android app, offline once your experiment shows “Offline ready”. Or connect sensors that measure continuously.",
          ),
        ),
        image: asset(
          "1rKxyEqWQYSjeyhgfJHoi2",
          "3qMrbuWkMp0y4ctV21rEOD/7ea83eda7249767fef6b84243cf143bc/2025-06-11_JII_documentation_fieldwork_29__2_.jpg",
          "MultispeQ in barley",
          6000,
          4000,
        ),
        imageAlt: "Hands holding a MultispeQ and a phone among barley plants",
        link: button(
          "guide-measure",
          "How to take a reading",
          "https://docs.openjii.org/guide/measuring/taking-measurements",
        ),
        imageFocus: "center",
      }),
      feature("analyze", {
        title: "Analyze",
        text: richText(
          paragraph(
            "Check, filter and plot your measurements in the browser. Export them to CSV or Parquet for R or Python.",
          ),
        ),
        plot: "tomato-leaf-temperature",
        caption:
          "How did leaf temperature differ between watering groups? One dot per plant per day. All plant averages were below air temperature.",
        link: button("see-plots", "See the plots", "/plots"),
      }),
      feature("share", {
        title: "Share",
        text: richText(
          paragraph(
            "New experiments are public by default. You can keep one private for up to 365 days before it becomes public.",
          ),
        ),
        image: asset(
          "4zrOIfxuwWP6dY3Lz5zCEQ",
          "4zrOIfxuwWP6dY3Lz5zCEQ/512d57c0aa91c2995cc4146c40936c82/2025-06-11_JII_documentation_fieldwork_16.jpg",
          "Researchers comparing instruments",
          1200,
          800,
        ),
        imageAlt: "Five researchers standing in a barley field, comparing handheld instruments",
        link: button(
          "guide-share",
          "How sharing works",
          "https://docs.openjii.org/guide/sharing/visibility-embargo",
        ),
        imageFocus: "right",
      }),
    ],
  },
  featuredPlot: feature("plot-barley-week", {
    title: "Do leaves use less of the light at midday?",
    text: richText(
      paragraph(
        "On all {weekDays} days, average photosystem II efficiency was lower at noon than in the morning or evening. The lower chart shows it as the yield of photosystem II. Each hour is the mean of about {sensorsAbout} sensors.",
      ),
    ),
    plot: "barley-week",
    caption:
      "Barley. Mean of all Ambit sensors for each hour, {weekStart} to {weekEnd}, Amsterdam time. The gaps are nights, when no flashes were taken.\nLeft out: light readings above {lightLimit} µmol m⁻² s⁻¹ ({lightLeftOutPercent}%) and flashes with a missing reference or a value outside {yieldLowest} to {yieldHighest} ({flashesLeftOutPercent}%).",
    limits:
      "Change over the season, or why the level differs from one day to the next. Means also hide how much single leaves differ.",
    link: button(
      "guide-panels",
      "How to split a chart into panels",
      "https://docs.openjii.org/guide/data-analysis/viewing-data#split-a-chart-into-panels",
    ),
  }),
  assistantTeaser: feature("assistant", {
    title: "Ask about your experiment",
    text: richText(
      quote(
        "“Which tables in this experiment have a column for leaf temperature? Show me the column names.”",
      ),
      paragraph(
        "Ask your assistant without exporting a CSV. Even with basic read access, the app and its provider can receive measurements from private experiments you can open, along with your name and email address.",
      ),
    ),
    link: button("connect-assistant", "How to connect an assistant", "/assistant"),
  }),
  institute: feature("institute", {
    title: "Jan IngenHousz Institute",
    text: richText(
      paragraph(
        "openJII is hosted and supported by the Jan IngenHousz Institute (JII), an open-science research institute working to understand and improve photosynthesis.",
      ),
    ),
    image: asset(
      "7wKEQqH63yKQh3BdXfa8Yi",
      "7wKEQqH63yKQh3BdXfa8Yi/02eb16931afb0e5b9a417a24b13a0e07/2025-06-11_JII_documentation_fieldwork_43__1__1.webp",
      "Measuring barley plots",
      1600,
      1068,
    ),
    imageAlt: "Four researchers measuring plants in separate plots of a barley field",
    imageFocus: "top",
    link: button(
      "visit-jii",
      "Visit the Jan IngenHousz Institute",
      "https://www.jan-ingenhousz-institute.org/",
    ),
  }),
};

export const barleyPath = "/platform/experiments/81a85e53-7971-4e00-b531-a1ac043b61f3";
export const droughtPath =
  "/platform/experiments/e0acb807-5a1a-4f35-8902-a1d8629d4cc9/dashboards/338ca43f-12ad-4ff0-94dc-1758cbbb30c1";
export const polytunnelPath =
  "/platform/experiments/65bcfd2d-372f-4da6-89ff-7bb956903bc8/dashboards/496e04fb-0aaf-4c19-a2e6-f45aeb1baeaf";

export const featuredTrials = [
  feature("barley", {
    title: "Barley in the field",
    subtitle: "Ambit Barley Nergena 2026",
    link: button("barley", "Open the experiment", barleyPath),
  }),
  feature("drought", {
    title: "Tomato under drought",
    link: button("drought", "Open the dashboard", droughtPath),
  }),
  feature("polytunnel", {
    title: "Tomato in a polytunnel",
    link: button("polytunnel", "Open the dashboard", polytunnelPath),
  }),
];

type ProductEntry = NonNullable<PublicHomeProduct["product"]>;

const productEntry = (
  id: string,
  { parts = [], ...fields }: Partial<ProductFeature> & { parts?: ProductFeature[] },
): ProductEntry => ({
  ...feature(id, {}),
  anchor: null,
  imageDark: null,
  imageNarrow: null,
  imageNarrowDark: null,
  ...fields,
  partsCollection: { items: parts },
});
const screenshot = (name: string, width = 3200, height = 2000) =>
  asset(name, `${name}.png`, name, width, height);
const inWords = (title: string, words: string) => ({ title, text: richText(paragraph(words)) });
const GUIDES = "https://docs.openjii.org/guide";
const question = (id: string, words: string, answer: string) => ({
  __typename: "ComponentFaqQuestion" as const,
  sys: entry(id),
  question: words,
  answer: richText(paragraph(answer)),
});

export const homeProductFixture: PublicHomeProduct = {
  __typename: "PageHomeFeatures",
  sys: { id: "home-features" },
  product: productEntry("product", {
    ...inWords(
      "Plan it on the web, measure with your phone",
      "You set up the measurement in the browser and your team takes it to the field.",
    ),
    link: button("see-product", "See the product", "/product"),
    image: screenshot("dashboard-light"),
    imageDark: screenshot("dashboard-dark"),
    imageNarrow: screenshot("dashboard-light-crop", 878, 940),
    imageNarrowDark: screenshot("dashboard-dark-crop", 878, 940),
    imageAlt: "A dashboard in the openJII web platform",
    parts: [
      productEntry("product-phone", {
        title: "The phone app",
        image: screenshot("phone", 1080, 2340),
        imageAlt: "The openJII phone app",
      }),
    ],
  }),
  sectionsCollection: {
    items: [
      productEntry("walk-set-up", {
        ...inWords("Set up the measurement once", "A workbook holds the instructions."),
        link: button("workbooks", "How workbooks work", `${GUIDES}/experiments/workbooks`),
        image: screenshot("workbook"),
        imageAlt: "A workbook",
      }),
      productEntry("walk-measure", {
        ...inWords("Keep measuring without a signal", "The app saves each reading on the phone."),
        anchor: "measure",
        link: button("field", "Prepare for the field", `${GUIDES}/measuring/taking-measurements`),
        image: screenshot("hands", 1600, 1067),
        imageAlt: "Hands holding a phone and a MultispeQ",
        parts: [
          productEntry("walk-measure-phone", {
            title: "A question in the phone app",
            image: screenshot("phone-question", 1080, 2340),
            imageAlt: "A question in the openJII phone app",
          }),
        ],
      }),
      productEntry("walk-data", {
        ...inWords("Look at the data the same day", "New rows appear in the table."),
        plot: "tomato-leaf-temperature",
        link: button("real-plots", "See real plots", "/plots"),
        image: screenshot("table"),
        imageAlt: "A data table",
      }),
      productEntry("walk-share", {
        ...inWords("Decide who sees it, and when", "New experiments are public by default."),
        link: button("sharing", "How sharing works", `${GUIDES}/sharing/visibility-embargo`),
      }),
    ],
  },
  worksWith: productEntry("works-with", {
    title: "Instruments, files and code it works with",
    link: button("facts", "All the facts", "/product#facts"),
    parts: [
      productEntry("by-hand", {
        ...inWords("By hand", "MultispeQ, over Bluetooth or USB"),
        link: button("iphone", "What works with an iPhone", "/product#phone-app"),
      }),
      productEntry("in-place", inWords("In place", "Ambit sensors through an Ambyte")),
      productEntry("files-in", inWords("Files in", "CSV, TSV, Parquet, JSON, NDJSON")),
      productEntry("files-out", inWords("Files out", "CSV, Parquet, Excel, JSON, NDJSON")),
      productEntry("code", inWords("Code", "REST API with your own key")),
    ],
  }),
  featuredExperimentsCollection: { items: featuredTrials },
  start: productEntry("start", {
    title: "Start with one experiment",
    link: button("start-sign-up", "Sign up for free", "/login"),
    parts: [
      productEntry("account", inWords("Create an account", "With your email, GitHub or ORCID.")),
      productEntry("reading", inWords("Take a reading", "Install the Android app.")),
    ],
  }),
  startQuestionsCollection: {
    items: [
      question("iphone", "Is there an iPhone app?", "No. You can still open the web platform."),
      question("signal", "Does it work without a signal?", "Yes, after you sign in online once."),
    ],
  },
};

export const plotsFixture: PublicPlotsFieldsFragment = {
  __typename: "PageHomeFeatures",
  sys: { id: "home-features" },
  plotsTitle: "Plots",
  plotsIntro: "Explore measurements from public openJII experiments, one question at a time.",
  plotsImage: asset(
    "4HQeWGf0Nkj4ATfxlio4C0",
    "4HQeWGf0Nkj4ATfxlio4C0/c820e5d82bd3d1476ad299abd6f45f10/2025-05-21_JII_documentation_fieldwork_7__1_.jpg",
    "Fieldwork",
    6000,
    4000,
  ),
  plotsImageAlt: "Two researchers kneel among field plots, one holding a MultispeQ and a phone.",
  plotsSeo: null,
  featuredExperimentsCollection: null,
  plotsCollection: {
    items: [
      feature("plot-barley-flash", {
        title: "What does a leaf do with light?",
        text: richText(
          paragraph(
            "Before the flash, the leaf gives off a steady glow. The flash briefly fills its light-using machinery, so the glow roughly doubles. Just before the flash, photosystem II used an estimated {flashYieldPercent}% of the light it absorbed to drive photochemistry. This is the yield of photosystem II, here {flashYield}.",
          ),
        ),
        plot: "barley-flash",
        caption:
          "The shaded band marks the {flashSeconds}-second flash. The signal dips twice near the end because the sensor’s LED steps down twice, then back up. The first reading, taken as the sensor started up, is left out. The line is not smoothed.",
        limits:
          "This trace comes from one leaf. The signal is divided by the sensor’s reference, so it has no unit. Its height alone does not say how healthy a leaf is.",
        link: button(
          "guide-curve",
          "How to plot a curve for each measurement",
          "https://docs.openjii.org/guide/data-analysis/viewing-data#plot-the-curve-for-each-measurement",
        ),
      }),
      sectionsFixture.featuredPlot,
      feature("plot-tomato", {
        title: "How did leaf temperature differ between watering groups?",
        text: richText(
          paragraph(
            "Relative to the air, the drought group averaged {tomatoGap1} °C warmer than the watered group on {tomatoDay1} and {tomatoGap3} °C warmer on {tomatoDay3}. On {tomatoDay2}, after rewatering, the gap was {tomatoGap2} °C. Light and sampling times differed, so we can’t tell how much watering changed the gap.",
          ),
        ),
        plot: "tomato-leaf-temperature",
        caption:
          "One dot per plant per day. All plant averages were below air temperature. Each dot is the mean of all readings on that plant that day. Bars mark the group means.",
        limits:
          "How much watering changed the gap on {tomatoDay2}. The groups were measured in different light and at different times of day.",
        link: button(
          "guide-visualization",
          "How to build a saved visualization",
          "https://docs.openjii.org/guide/data-analysis/viewing-data#build-a-saved-visualization",
        ),
      }),
    ],
  },
};

const GUIDE = "https://docs.openjii.org/guide/get-started";

export const assistantFixture: PublicAssistantFieldsFragment = {
  __typename: "PageHomeFeatures",
  sys: { id: "home-features" },
  assistantSeo: null,
  assistantPage: {
    ...feature("assistant-page", {
      title: "Ask your assistant about an openJII experiment",
      text: richText(
        paragraph(
          "Find the table you need, check a few readings or look up the steps your team saved in a workbook. The Model Context Protocol (MCP) connects your assistant to openJII.",
        ),
      ),
      link: button("guide-assistant", "Connect an assistant", `${GUIDE}/connect-an-assistant`),
      image: asset(
        "4HQeWGf0Nkj4ATfxlio4C0",
        "4HQeWGf0Nkj4ATfxlio4C0/c820e5d82bd3d1476ad299abd6f45f10/2025-05-21_JII_documentation_fieldwork_7__1_.jpg",
        "Plot labels",
        6000,
        4000,
      ),
      imageAlt:
        "Two researchers kneeling beside rows of young plants, each plot marked with a white label",
      imageFocus: "top",
    }),
    partsCollection: {
      items: [
        feature("assistant-notice", {
          title: "Basic access includes private data",
          text: richText(
            paragraph(
              "The app and its provider can receive measurements from any private experiment you can open, even one a colleague shared with you. They can also receive your name, email address, organization memberships and roles, and visible contributor details. Naming one experiment in a question doesn’t limit the app’s access to that experiment. Check what your group allows you to share before you connect.",
            ),
          ),
        }),
        feature("assistant-questions", {
          title: "Questions to try",
          text: richText(
            paragraph(
              "Start with the experiment or workbook you mean. Give the assistant its openJII ID, or ask it to find the item by name and check the link before it continues.",
            ),
            quote(
              "“Which tables in this experiment have a column for leaf temperature? Show me the column names.”",
            ),
            quote(
              "“In the five newest rows of this table, are any plot labels missing? Show only the measurement times and plot labels. Stop if either column is missing.”",
            ),
            quote(
              "“Where does this workbook ask for a plot label? Show me the wording and link to the workbook.”",
            ),
            quote(
              "“Did the instructions for choosing a leaf change between these two published workbook versions? Show the wording in each version, or say if you can’t find it.”",
            ),
            paragraph(
              "Basic read access is enough if you can open the items you ask about. Check the column names and rows on the experiment’s Data tab. A blank label in a row tells you what the table contains. To find out whether someone missed a plot, compare the records with your field plan.",
            ),
          ),
        }),
        feature("assistant-connect", {
          title: "Connect with basic access",
          text: richText(
            paragraph(
              "Choose your app in the guide. It covers Antigravity CLI, Claude Code, Codex CLI and VS Code with Copilot. Start in the app, then sign in to openJII in your browser. You don’t need an API key.",
            ),
            paragraph(
              "Check the account, app and return address. For a new connection, leave ",
              bold("Allow API reads"),
              " and ",
              bold("Allow API changes"),
              " unchecked if you see them. Select ",
              bold("Approve"),
              " only if you trust the app. Follow the guide’s connection check before opening an experiment.",
            ),
          ),
          link: button("guide-assistant", "Connect an assistant", `${GUIDE}/connect-an-assistant`),
        }),
        feature("assistant-changes", {
          title: "Can it change my work?",
          text: richText(
            paragraph(
              "Basic access only lets the app read. An app can ask for two extra permissions. Both boxes start unchecked. ",
              bold("Allow API reads"),
              " adds access to records such as contact details and device information you can view. ",
              bold("Allow API changes"),
              " also requires API reads. Where changes are enabled, approving both lets the app change anything you can within the limits openJII sets for connected apps. That can include sharing or deleting work, changing device settings or even deleting your account where permitted. openJII won’t ask again for each action.",
            ),
          ),
          link: button(
            "guide-permissions",
            "Review app permissions",
            `${GUIDE}/create-account#approve-an-app-connection`,
          ),
        }),
        feature("assistant-stop", {
          title: "Stop access",
          text: richText(
            paragraph(
              "Under ",
              bold("Account → Security → Connected apps"),
              ", check the app name and date. ",
              bold("Recent changes"),
              " shows the changes the app requested in the past 90 days and their outcomes. Select ",
              bold("Disconnect"),
              " and confirm. This stops renewal and new changes. A request already in progress may finish. Basic reads can continue for up to 15 minutes. Disconnecting leaves earlier changes in place and can’t recall data already sent.",
            ),
          ),
          link: button(
            "guide-connected-apps",
            "Manage connected apps",
            `${GUIDE}/account-security-api-keys#connected-apps`,
          ),
        }),
      ],
    },
  },
};

const partner = (id: string, url: string, logo: ImageFieldsFragment) => ({
  __typename: "ComponentPartner" as const,
  sys: entry(id),
  subtitle: null,
  url,
  logo,
});

export const partnersFixture: PublicPartners = {
  partnersCollection: {
    items: [
      partner(
        "jii",
        "https://www.jan-ingenhousz-institute.org/",
        asset(
          "DCX5igdj3acW1jo6Nkkoc",
          "DCX5igdj3acW1jo6Nkkoc/520a6480c5b6858dbc0a82c858fa6fbf/JII_logo_BLACK.png",
          "Jan IngenHousz Institute",
          700,
          588,
        ),
      ),
      partner(
        "wur",
        "https://www.wur.nl/",
        asset(
          "74XpDm8db7YhXAB0nfkdRO",
          "74XpDm8db7YhXAB0nfkdRO/9156c4abf195abe9cc02bb5c61a66b4d/WUR_ZW_standard_2021.png",
          "Wageningen University & Research",
          948,
          281,
        ),
      ),
      partner(
        "msu",
        "https://prl.natsci.msu.edu/",
        asset(
          "4cuTBzzLIp02ts0VOF1mUS",
          "4cuTBzzLIp02ts0VOF1mUS/6d79f0d83a7b581b3db5d9af94f85baf/Michigan-State-University-Logo_1.png",
          "Michigan State University",
          3840,
          2160,
        ),
      ),
    ],
  },
};
