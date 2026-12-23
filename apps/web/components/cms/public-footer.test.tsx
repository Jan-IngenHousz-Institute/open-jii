import { createSession, createUseSessionResult } from "@/test/factories";
import { render, screen, within } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSession } from "@repo/auth/client";
import type { ButtonFieldsFragment, FooterFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { PublicFooter } from "./public-footer";

const sys = (id: string) => ({ id, publishedAt: null, environmentId: "master" });
const button = (label: string | null, url: string | null): ButtonFieldsFragment => ({
  __typename: "ComponentButton",
  sys: sys(label ?? "unnamed"),
  label,
  url,
});

const footer: FooterFieldsFragment = {
  __typename: "Footer",
  sys: sys("footer"),
  internalName: null,
  brand: null,
  title: "Free, open-source software",
  badge: "A badge",
  menuTitle: "Menu",
  menuButtonsCollection: {
    items: [button("Blog", "/blog"), button("Docs", "https://docs.openjii.org/"), null],
  },
  supportTitle: "Support",
  supportButtonsCollection: {
    items: [button("Policies", "/policies"), button("Contact", "#"), button(null, "/nowhere")],
  },
  copyright: "© 2026 Jan IngenHousz Institute",
};

const renderFooter = (props: Partial<Parameters<typeof PublicFooter>[0]> = {}) =>
  render(
    <PublicFooter footerData={footer} livePages={[]} preview={false} locale="en-US" {...props} />,
  );

const listed = () => {
  const lists = screen.queryByRole("navigation", { name: "footer.links" });
  return lists
    ? within(lists)
        .queryAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")])
    : [];
};

beforeEach(() => vi.mocked(useSession).mockReturnValue(createUseSessionResult()));

describe("PublicFooter", () => {
  it("shows the editors' title, copyright and usable links", () => {
    renderFooter();
    expect(screen.getByText("Free, open-source software")).toBeInTheDocument();
    expect(screen.getByText("© 2026 Jan IngenHousz Institute")).toBeInTheDocument();
    expect(listed()).toEqual([
      ["Blog", "/en-US/blog"],
      ["Docs", "http://localhost:3010/"],
      ["Policies", "/en-US/policies"],
    ]);
  });

  it("leads to the assistant page at the end of the menu, only while there is one", () => {
    renderFooter();
    expect(screen.queryByRole("link", { name: "footer.assistant" })).not.toBeInTheDocument();
    renderFooter({
      livePages: ["/assistant"],
      footerData: { ...footer, supportButtonsCollection: null },
    });
    expect(
      within(screen.getAllByRole("navigation", { name: "footer.links" })[1])
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Blog", "/en-US/blog"],
      ["Docs", "http://localhost:3010/"],
      ["footer.assistant", "/en-US/assistant"],
    ]);
  });

  it.each([
    { livePages: [], shown: ["Blog", "Policies"] },
    { livePages: ["/product"], shown: ["Product", "Blog", "Policies"] },
    { livePages: ["/product", "/plots"], shown: ["Product", "Plots", "Blog", "Policies"] },
  ])("links only to the pages that are live: $livePages", ({ livePages, shown }) => {
    const menuButtonsCollection = {
      items: [
        button("Product", "/product"),
        button("Plots", "/plots#barley"),
        button("Assistants", "/assistant"),
        button("Blog", "/blog"),
      ],
    };
    renderFooter({ footerData: { ...footer, menuButtonsCollection }, livePages });
    expect(listed().map(([label]) => label)).toEqual(shown);
  });

  it("shows a button without a destination as words", () => {
    renderFooter();
    expect(screen.getByText("Contact").closest("a")).toBeNull();
  });

  it("links an e-mail address", () => {
    renderFooter({
      footerData: {
        ...footer,
        supportButtonsCollection: { items: [button("Contact", "mailto:contact@example.com")] },
      },
    });
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute(
      "href",
      "mailto:contact@example.com",
    );
  });

  it.each([null, undefined])(
    "keeps releases, cookie settings and GitHub without a footer: %s",
    (footerData) => {
      renderFooter({ footerData });
      expect(listed()).toEqual([]);
      expect(screen.queryByRole("heading")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "footer.releases" })).toHaveAttribute(
        "href",
        "/en-US/releases",
      );
      expect(screen.getByRole("link", { name: "footer.cookieSettings" })).toHaveAttribute(
        "href",
        "/en-US/cookie-settings",
      );
      expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute(
        "href",
        "https://github.com/Jan-IngenHousz-Institute/open-jii",
      );
    },
  );

  it("leaves out a list with nothing to show, with its heading", () => {
    renderFooter({ footerData: { ...footer, supportButtonsCollection: { items: [null] } } });
    expect(screen.getByRole("heading", { name: "Menu" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Support" })).not.toBeInTheDocument();
  });

  it("asks only a guest to sign up", () => {
    const { unmount } = renderFooter();
    expect(screen.getByRole("link", { name: "header.signUp" })).toHaveAttribute(
      "href",
      "/en-US/login",
    );
    unmount();

    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    renderFooter();
    expect(screen.queryByRole("link", { name: "header.signUp" })).not.toBeInTheDocument();
  });

  it("holds the newsletter form it is given", () => {
    renderFooter({ newsletterSlot: <form aria-label="Newsletter" /> });
    expect(screen.getByRole("form", { name: "Newsletter" })).toBeInTheDocument();
  });
});
