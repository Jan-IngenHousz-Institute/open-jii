import { createSession, createUserProfile, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { draftMode } from "next/headers";
import { usePathname } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLivePages } from "~/components/cms/live-pages";
import { getContentfulClients } from "~/lib/contentful";

import { contract } from "@repo/api/contract";
import { authClient, useSession } from "@repo/auth/client";
import { ThemeProvider } from "@repo/ui/components/theme";

import { PublicHeader } from "./public-header";

vi.mock("~/components/cms/live-pages", () => ({ loadLivePages: vi.fn() }));
vi.mock("@/components/language-switcher", () => ({ LanguageSwitcher: () => null }));

const published = vi.fn();
const preview = vi.fn();
const button = (id: string, label: string, url: string) => ({ sys: { id }, label, url });
const menu = (...items: unknown[]) => ({
  footerCollection: { items: [{ navigationButtonsCollection: { items } }] },
});
const plots = button("plots", "Plots", "/plots");
const docs = button("docs", "Docs", "https://docs.openjii.org/");
const platform = button("platform", "Platform", "/platform");

function signIn() {
  const session = createSession({ user: { id: "ada", email: "ada@example.com" } });
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: session }));
  server.mount(contract.users.getUserProfile, {
    body: createUserProfile({ userId: "ada", firstName: "Ada", lastName: "Lovelace" }),
  });
}

const renderHeader = async () => render(await PublicHeader({ locale: "en-US" }));

// jsdom applies no widths, so the wide row and the phone menu are both there.
const wideRow = () => screen.getAllByRole("navigation")[0];
const details = () => screen.getByRole<HTMLDetailsElement>("group");
const phoneMenu = () => within(details());
const menuButton = () => details().querySelector("summary");

beforeEach(() => {
  published.mockReset().mockResolvedValue(menu(plots, docs, platform));
  preview.mockReset().mockResolvedValue(menu(plots));
  vi.mocked(loadLivePages).mockReset().mockResolvedValue(["/product", "/plots", "/assistant"]);
  vi.mocked(usePathname).mockReturnValue("/en-US");
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicNavigation: published },
    previewClient: { publicNavigation: preview },
  } as never);
});

describe("PublicHeader links", () => {
  it("starts with a link past the header", async () => {
    await renderHeader();
    const [first] = screen.getAllByRole("link");
    expect(first).toHaveAccessibleName("header.skip");
    expect(first).toHaveAttribute("href", "#content");
  });

  it("shows the editors' links in their order, then log in and sign up", async () => {
    await renderHeader();
    const links = within(wideRow()).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Plots", "/en-US/plots"],
      ["Docs", "http://localhost:3010/"],
      ["Platform", "/en-US/platform"],
      ["header.logIn", "/en-US/login"],
      ["header.signUp", "/en-US/login"],
    ]);
  });

  it.each([
    ["/en-US", 0],
    ["/en-US/", 0],
    ["/en-US/faq", 1],
  ])("on %s has %i sign-up button beside the phone menu", async (pathname, count) => {
    vi.mocked(usePathname).mockReturnValue(pathname);
    await renderHeader();
    expect(screen.queryAllByText("header.signUpShort")).toHaveLength(count);
    expect(phoneMenu().getByText("header.signUp")).toBeInTheDocument();
  });

  it("is the same with and without a slash at the end of the address", async () => {
    published.mockResolvedValue(menu(button("home", "Home", "/"), plots, docs));
    const markupAt = async (pathname: string) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      const { container, unmount } = await renderHeader();
      const markup = container.innerHTML.replace(/_r_\w+_/g, "id");
      unmount();
      return markup;
    };
    expect(await markupAt("/en-US/")).toBe(await markupAt("/en-US"));
    expect(await markupAt("/en-US/plots/")).toBe(await markupAt("/en-US/plots"));
  });

  it.each([
    { name: "Product", url: "/product" },
    { name: "Plots", url: "/plots" },
    { name: "Assistants", url: "/assistant" },
  ])("leads to $url only while it is live", async ({ name, url }) => {
    published.mockResolvedValue(menu(button("page", name, url), docs));
    for (const livePages of [[url], []]) {
      vi.mocked(loadLivePages).mockResolvedValue(livePages);
      const { unmount } = await renderHeader();
      for (const place of [within(wideRow()), phoneMenu()])
        expect(place.queryAllByRole("link", { name })).toHaveLength(livePages.length);
      expect(within(wideRow()).getByRole("link", { name: "Docs" })).toBeInTheDocument();
      unmount();
    }
  });

  it("marks the page being read in both menus", async () => {
    vi.mocked(usePathname).mockReturnValue("/en-US/plots");
    await renderHeader();
    for (const link of screen.getAllByRole("link", { name: "Plots" }))
      expect(link).toHaveAttribute("aria-current", "page");
    expect(within(wideRow()).getByRole("link", { name: "Docs" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("leaves out links that cannot be used and links listed twice", async () => {
    published.mockResolvedValue(
      menu(plots, plots, null, button("bad", "Unsafe", "javascript:alert(1)")),
    );
    await renderHeader();
    expect(within(wideRow()).getAllByRole("link", { name: "Plots" })).toHaveLength(1);
    expect(screen.queryByText("Unsafe")).not.toBeInTheDocument();
  });

  it("reads unpublished links only in draft mode", async () => {
    await renderHeader();
    expect(published).toHaveBeenCalledWith({ locale: "en-US", preview: false });
    expect(preview).not.toHaveBeenCalled();

    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    await renderHeader();
    expect(preview).toHaveBeenCalledWith({ locale: "en-US", preview: true });
    expect(published).toHaveBeenCalledTimes(1);
  });

  it("keeps the way home and in when Contentful cannot be read", async () => {
    published.mockRejectedValue(new Error("unavailable"));
    await renderHeader();
    expect(screen.getByRole("link", { name: "header.home" })).toHaveAttribute("href", "/en-US");
    expect(within(wideRow()).getAllByRole("link")).toHaveLength(2);
  });

  it("has every link in the server's markup, so it works without scripts", async () => {
    const container = document.createElement("div");
    const header = await PublicHeader({ locale: "en-US" });
    container.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>{header}</QueryClientProvider>,
    );
    const details = container.querySelector("details");
    expect(details?.querySelector("summary")).not.toBeNull();
    expect([...(details?.querySelectorAll("a") ?? [])].map((link) => link.textContent)).toEqual([
      "Plots",
      "Docs",
      "Platform",
      "header.signUp",
      "header.logIn",
    ]);
  });
});

describe("PublicHeader for a signed-in visitor", () => {
  it("offers the platform once, and no log in", async () => {
    signIn();
    await renderHeader();
    const row = within(wideRow());
    expect(row.queryByText("header.logIn")).not.toBeInTheDocument();
    expect(row.queryByText("Platform")).not.toBeInTheDocument();
    expect(row.getByRole("link", { name: "header.platform" })).toHaveAttribute(
      "href",
      "/en-US/platform",
    );
  });

  it("keeps account and sign out in the account menu", async () => {
    signIn();
    const user = userEvent.setup();
    await renderHeader();
    await user.click(screen.getByRole("button", { name: "header.accountMenu" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["auth.account", "auth.signOut"]);
    expect(items[0]).toHaveAttribute("href", "/en-US/platform/account");

    await user.click(items[1]);
    await waitFor(() => expect(authClient.signOut).toHaveBeenCalled());
  });

  it("keeps account and sign out in the phone menu", async () => {
    signIn();
    await renderHeader();
    expect(phoneMenu().getByRole("link", { name: "auth.account" })).toBeInTheDocument();
    expect(phoneMenu().getByRole("button", { name: "auth.signOut" })).toBeInTheDocument();
    expect(await phoneMenu().findByText("Ada Lovelace")).toBeInTheDocument();
    expect(phoneMenu().getByText("ada@example.com")).toBeInTheDocument();
  });
});

describe("PublicHeader theme button", () => {
  const themeButton = { name: "common.switchToDarkMode" };

  // Test files share one page, so the next file would start in dark mode.
  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.removeProperty("color-scheme");
  });

  it("switches to dark from the wide row and from the phone menu", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider attribute="class" defaultTheme="light">
        {await PublicHeader({ locale: "en-US" })}
      </ThemeProvider>,
    );
    expect(phoneMenu().getByRole("button", themeButton)).toBeInTheDocument();
    await user.click(within(wideRow()).getByRole("button", themeButton));
    expect(document.documentElement).toHaveClass("dark");
    expect(
      phoneMenu().getByRole("button", { name: "common.switchToLightMode" }),
    ).toBeInTheDocument();
  });

  it("is not in the server's markup, because it does nothing without scripts", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        {await PublicHeader({ locale: "en-US" })}
      </QueryClientProvider>,
    );
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("PublicHeader phone menu", () => {
  it("closes on Escape and gives the focus back to its button", async () => {
    await renderHeader();
    details().open = true;
    const docsLink = phoneMenu().getByRole("link", { name: "Docs" });
    docsLink.focus();
    fireEvent.keyDown(docsLink, { key: "Escape" });
    expect(details().open).toBe(false);
    expect(menuButton()).toHaveFocus();
  });

  it("leaves the focus alone on Escape while it is closed", async () => {
    await renderHeader();
    const home = screen.getByRole("link", { name: "header.home" });
    home.focus();
    fireEvent.keyDown(home, { key: "Escape" });
    expect(home).toHaveFocus();
  });

  it("closes when a link in it is followed", async () => {
    await renderHeader();
    details().open = true;
    // jsdom cannot follow a document link.
    document.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(phoneMenu().getByRole("link", { name: "Plots" }));
    expect(details().open).toBe(false);
  });

  it("keeps the focus on what it shows, in both directions", async () => {
    await renderHeader();
    // jsdom has no layout, so what the styles hide is told apart here.
    const skip = screen.getByRole("link", { name: "header.skip" });
    Element.prototype.checkVisibility = function () {
      return !wideRow().contains(this) && this !== skip;
    };
    details().open = true;
    const home = screen.getByRole("link", { name: "header.home" });
    const last = phoneMenu().getAllByRole("button").at(-1);
    last?.focus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(home).toHaveFocus();
    fireEvent.keyDown(home, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    Reflect.deleteProperty(Element.prototype, "checkVisibility");
  });

  it("takes the page behind it out of reach while it is open", async () => {
    render(
      <div className="public-site">
        {await PublicHeader({ locale: "en-US" })}
        <main />
      </div>,
    );
    const main = screen.getByRole("main", { hidden: true });
    details().open = true;
    await waitFor(() => expect(main).toHaveAttribute("inert"));
    details().open = false;
    await waitFor(() => expect(main).not.toHaveAttribute("inert"));
  });
});
