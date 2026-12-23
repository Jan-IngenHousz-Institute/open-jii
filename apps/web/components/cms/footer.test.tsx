import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { ButtonFieldsFragment, FooterFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { HomeFooter } from "./footer";

const sys = (id: string) => ({ id, publishedAt: null, environmentId: "master" });
const button = (label: string, url: string): ButtonFieldsFragment => ({
  __typename: "ComponentButton",
  sys: sys(label),
  label,
  url,
});
const footer: FooterFieldsFragment = {
  __typename: "Footer",
  sys: sys("footer"),
  internalName: null,
  brand: null,
  title: null,
  badge: null,
  menuTitle: "Menu",
  supportTitle: "Support",
  copyright: null,
  menuButtonsCollection: {
    items: [
      button("Product", "/product"),
      button("Plots", "/plots#barley"),
      button("Blog", "/blog"),
    ],
  },
  supportButtonsCollection: {
    items: [button("Assistants", "/assistant"), button("FAQ", "/faq")],
  },
};

const FIXED = ["Releases", "Cookie Settings", "GitHub"];
const shown = (livePages: string[]) => {
  render(<HomeFooter footerData={footer} livePages={livePages} preview={false} locale="en-US" />);
  return screen
    .getAllByRole("link")
    .map(({ textContent }) => textContent)
    .filter((label) => label && !FIXED.includes(label));
};

describe("HomeFooter", () => {
  it.each([
    { livePages: [], links: ["Blog", "FAQ"] },
    { livePages: ["/plots"], links: ["Plots", "Blog", "FAQ"] },
    {
      livePages: ["/product", "/plots", "/assistant"],
      links: ["Product", "Plots", "Blog", "Assistants", "FAQ"],
    },
  ])("links only to the pages that are live: $livePages", ({ livePages, links }) => {
    expect(shown(livePages)).toEqual(links);
  });

  it("leaves out a page to come that is linked by its full address", () => {
    const assistant = button("Assistants", "https://www.openjii.org/en-US/assistant");
    const menuButtonsCollection = { items: [assistant, button("Blog", "/blog")] };
    render(
      <HomeFooter
        footerData={{ ...footer, menuButtonsCollection }}
        livePages={["/product"]}
        preview={false}
        locale="en-US"
      />,
    );
    expect(screen.getByRole("link", { name: "Blog" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Assistants" })).not.toBeInTheDocument();
  });

  it("can be reached at the newsletter, where the docs send subscribers", () => {
    render(
      <HomeFooter
        footerData={footer}
        livePages={[]}
        preview={false}
        locale="en-US"
        newsletterSlot={<p>Subscribe</p>}
      />,
    );
    expect(document.getElementById("newsletter")).toHaveTextContent("Subscribe");
  });
});
