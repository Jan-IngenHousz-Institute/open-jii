import { createSession, createUseSessionResult } from "@/test/factories";
import {
  assistantFixture,
  heroFixture,
  paragraph,
  quote,
  richText,
  sectionsFixture,
} from "@/test/public-home-fixtures";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { screen, within } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentfulPreviewProvider } from "~/components/cms/contentful/ctf-preview-provider";
import { hasPublicAssistant } from "~/components/cms/public-assistant/load-public-assistant";
import { getContentfulClients } from "~/lib/contentful";
import { isFeatureFlagEnabled } from "~/lib/posthog-server";

import { useSession } from "@repo/auth/client";
import type { PublicAssistantFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import AssistantPage, { generateMetadata } from "./page";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.mock("~/lib/posthog-server", () => ({ isFeatureFlagEnabled: vi.fn() }));
vi.mock("~/components/cms/public-page", () => ({
  PublicPage: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

type AssistantEntry = NonNullable<PublicAssistantFieldsFragment["assistantPage"]>;

const publicHome = vi.fn();
const publicAssistant = vi.fn();
const publicAssistantDrafts = vi.fn();
const props = { params: Promise.resolve({ locale: "en-US" }) };
const GUIDE = "https://docs.openjii.org/guide/get-started";

const launched = {
  pageHomeHeroCollection: { items: [heroFixture] },
  pageHomeFeaturesCollection: { items: [sectionsFixture] },
};
const { assistantPage: entry } = assistantFixture;
const [notice, questions, connect] = entry?.partsCollection?.items ?? [];
const answer = (page: Partial<AssistantEntry> | null = {}) => ({
  pageHomeFeaturesCollection: {
    items: [{ ...assistantFixture, assistantPage: page && { ...entry, ...page } }],
  },
});

const section = (title: string) => {
  const found = screen.getByRole("heading", { level: 2, name: title }).closest("section");
  if (!found) throw new Error(`No section ${title}`);
  return found;
};

beforeEach(() => {
  publicHome.mockReset().mockResolvedValue(launched);
  publicAssistant.mockReset().mockResolvedValue(answer());
  publicAssistantDrafts.mockReset().mockResolvedValue(answer({ title: "Draft title" }));
  vi.mocked(isFeatureFlagEnabled).mockReset().mockResolvedValue(true);
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(notFound).mockImplementation(() => {
    throw new Error("not found");
  });
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicHome, publicAssistant },
    previewClient: { publicHome, publicAssistant: publicAssistantDrafts },
  } as never);
});

describe("Assistant page", () => {
  it("says first what basic access includes, then how to ask, connect and stop", async () => {
    renderPublic(await AssistantPage(props));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Ask your assistant about an openJII experiment",
    );
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "Basic access includes private data",
      "Questions to try",
      "Connect with basic access",
      "Can it change my work?",
      "Stop access",
    ]);
    expect(section("Basic access includes private data")).toHaveTextContent(
      /any private experiment you can open.*your name, email address/,
    );
    expect(section("Can it change my work?")).toHaveTextContent(
      /Allow API reads.*Allow API changes.*deleting work.*deleting your account/,
    );
    expect(section("Stop access")).toHaveTextContent(/Disconnect.*for up to 15 minutes/);
  });

  it("shows the first question at the top and lists the other three below, then the text after them", async () => {
    renderPublic(await AssistantPage(props));
    const [first] = screen.getAllByText(/^“Which tables in this experiment/);
    const part = section("Questions to try");
    expect(screen.getAllByText(/^“Which tables in this experiment/)).toHaveLength(1);
    expect(part).not.toContainElement(first);
    const items = within(part).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[3]).toHaveTextContent(/^Basic read access is enough/);
    expect(part).toHaveTextContent(/Start with the experiment.*Basic read access is enough/);
  });

  it("leads to the guide, the permissions and the connected apps", async () => {
    renderPublic(await AssistantPage(props));
    const hrefs = Object.fromEntries(
      screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
    );
    expect(hrefs).toEqual({
      "Sign up for free": "/en-US/login",
      "Connect an assistant": `${GUIDE}/connect-an-assistant`,
      "Review app permissions": `${GUIDE}/create-account#approve-an-app-connection`,
      "Manage connected apps": `${GUIDE}/account-security-api-keys#connected-apps`,
    });
  });

  it("does not ask someone who is signed in to sign up", async () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    renderPublic(await AssistantPage(props));
    expect(screen.queryByRole("link", { name: "Sign up for free" })).not.toBeInTheDocument();
  });

  it("reads several questions from one quote, as Contentful joins them", async () => {
    const joined = quote("One?");
    joined.content.push(paragraph("Two?"), paragraph(" "));
    publicAssistant.mockResolvedValue(
      answer({
        partsCollection: { items: [{ ...questions, text: richText(joined) }] } as never,
      }),
    );
    renderPublic(await AssistantPage(props));
    expect(screen.getByText("One?")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Two?"]);
  });

  it("needs no section for a single question, which stands at the top", async () => {
    publicAssistant.mockResolvedValue(
      answer({
        partsCollection: { items: [{ ...questions, text: richText(quote("One?")) }] } as never,
      }),
    );
    renderPublic(await AssistantPage(props));
    expect(screen.getByText("One?")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  it("keeps every paragraph between and after the questions, in the editors' order", async () => {
    const text = richText(
      paragraph("Before."),
      quote("One?"),
      paragraph("Ask your group first."),
      quote("Two?"),
      paragraph("After."),
    );
    publicAssistant.mockResolvedValue(
      answer({ partsCollection: { items: [{ ...questions, text }] } as never }),
    );
    renderPublic(await AssistantPage(props));
    expect(section("Questions to try").textContent).toMatch(
      /Before\..*Ask your group first\..*Two\?.*After\./,
    );
    expect(screen.getAllByText("One?")).toHaveLength(1);
  });

  it("keeps the link of a part whose only question stands at the top", async () => {
    const part = { ...questions, text: richText(quote("One?")), link: connect?.link };
    publicAssistant.mockResolvedValue(
      answer({ link: null, partsCollection: { items: [part] } as never }),
    );
    renderPublic(await AssistantPage(props));
    expect(
      within(section("Questions to try")).getByRole("link", { name: "Connect an assistant" }),
    ).toBeInTheDocument();
  });

  it("shows nothing broken with empty fields and unpublished entries", async () => {
    const bare = { text: null, link: null, image: null };
    publicAssistant.mockResolvedValue(
      answer({
        ...bare,
        partsCollection: {
          items: [
            null,
            { ...notice, title: null },
            { ...questions, text: null },
            { ...connect, ...bare },
          ],
        } as never,
      }),
    );
    const page = serverMarkup(await AssistantPage(props));
    expect(page.querySelectorAll("section")).toHaveLength(2);
    expect(page.querySelector("ul")).toBeNull();
    // Only the sky at the top, which is decoration.
    expect(page.querySelectorAll('img:not([alt=""])')).toHaveLength(0);
    expect(page.textContent).not.toMatch(/undefined|null|[{}]/);

    publicAssistant.mockResolvedValue(answer({ ...bare, partsCollection: null }));
    expect(serverMarkup(await AssistantPage(props)).querySelector("section")).toBeNull();
  });
});

describe("the release switch", () => {
  it("is a flag of its own, asked for nobody in particular", async () => {
    await AssistantPage(props);
    expect(isFeatureFlagEnabled).toHaveBeenCalledWith("public-assistant-page", undefined, {
      environment: expect.any(String) as string,
    });
  });

  it("hides the page and every link to it while it is off", async () => {
    vi.mocked(isFeatureFlagEnabled).mockResolvedValue(false);
    await expect(AssistantPage(props)).rejects.toThrow("not found");
    expect(await hasPublicAssistant("en-US")).toBe(false);
    expect(await generateMetadata(props)).toEqual({});
    expect(publicAssistant).not.toHaveBeenCalled();
  });

  it("does not count in draft mode, so that editors can finish the texts first", async () => {
    vi.mocked(isFeatureFlagEnabled).mockResolvedValue(false);
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    renderPublic(
      <ContentfulPreviewProvider locale="en-US" enableInspectorMode={false} enableLiveUpdates>
        {await AssistantPage(props)}
      </ContentfulPreviewProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft title");
  });

  it("is not even asked before the new home page is published", async () => {
    publicHome.mockResolvedValue({ ...launched, pageHomeHeroCollection: { items: [] } });
    await expect(AssistantPage(props)).rejects.toThrow("not found");
    expect(await hasPublicAssistant("en-US")).toBe(false);
    expect(isFeatureFlagEnabled).not.toHaveBeenCalled();
  });

  it.each([null, { title: null }])("needs a page with a title: %j", async (page) => {
    publicAssistant.mockResolvedValue(answer(page));
    await expect(AssistantPage(props)).rejects.toThrow("not found");
    expect(await hasPublicAssistant("en-US")).toBe(false);
  });

  it("fails regeneration if the home launch check cannot be read, but hides links elsewhere", async () => {
    publicHome.mockRejectedValue(new Error("Home unavailable"));
    await expect(AssistantPage(props)).rejects.toThrow("Home unavailable");
    expect(publicAssistant).not.toHaveBeenCalled();
    expect(await hasPublicAssistant("en-US")).toBe(false);
  });

  it("keeps a cached page up, and links to none, when Contentful cannot be read", async () => {
    publicAssistant.mockRejectedValue(new Error("Contentful 500"));
    await expect(AssistantPage(props)).rejects.toThrow("Contentful 500");
    expect(await hasPublicAssistant("en-US")).toBe(false);
  });
});

describe("what search engines read", () => {
  it("is the page's own title and first paragraph until its SEO entry says otherwise", async () => {
    expect(await generateMetadata(props)).toEqual({
      title: "Ask your assistant about an openJII experiment",
      description: expect.stringMatching(/^Find the table you need/) as string,
    });

    const seo = { pageTitle: "Assistants", pageDescription: "Connect one" };
    const [features] = answer().pageHomeFeaturesCollection.items;
    publicAssistant.mockResolvedValue({
      pageHomeFeaturesCollection: { items: [{ ...features, assistantSeo: seo }] },
    });
    expect(await generateMetadata(props)).toEqual({
      title: "Assistants",
      description: "Connect one",
    });
  });
});
