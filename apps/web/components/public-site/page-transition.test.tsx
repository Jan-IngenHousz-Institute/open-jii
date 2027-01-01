import { plotsFixture } from "@/test/public-home-fixtures";
import { renderPublic } from "@/test/public-site";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicArticle } from "~/components/cms/article/public-article";
import { PublicBlog } from "~/components/cms/article/public-blog";
import { PublicPlots } from "~/components/cms/public-plots/public-plots";

import type { PageBlogPostFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { fadeTheme } from "@repo/ui/components/public-site/fade-theme";
import { ThemeProvider } from "@repo/ui/components/theme";

import { PublicThemeToggle } from "./public-theme-toggle";
import { usePressEndsTransition } from "./use-press-ends-transition";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const names = vi.hoisted(() => [] as string[]);

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ViewTransition: ({ name, children }: { name?: string; children: ReactNode }) => {
    if (name) names.push(name);
    return children;
  },
}));

const LOCALE = "en-US";

const namesOf = (element: React.ReactElement) => {
  names.length = 0;
  renderPublic(element);
  return [...names];
};

const image = {
  __typename: "Asset" as const,
  sys: { id: "photo" },
  title: null,
  description: null,
  width: 1600,
  height: 1000,
  url: "https://images.ctfassets.net/space/leaf.jpg",
  contentType: "image/jpeg",
};
const post = (id: string, related: PageBlogPostFieldsFragment[] = []) =>
  ({
    __typename: "PageBlogPost",
    sys: { id, spaceId: "space" },
    internalName: id,
    slug: id,
    title: id,
    shortDescription: null,
    publishedDate: "2026-09-10T00:00:00.000Z",
    author: null,
    seoFields: null,
    featuredImage: image,
    content: null,
    relatedBlogPostsCollection: { items: related },
  }) as PageBlogPostFieldsFragment;

describe("the pictures and plots that open into a page", () => {
  it("have the same name on the list and on the page of the post", () => {
    const [first, second] = [post("first"), post("second")];
    expect(
      namesOf(
        <PublicBlog featured={first} posts={[first, second]} locale={LOCALE} preview={false} />,
      ),
    ).toEqual(["public-picture-first", "public-picture-second"]);
    expect(namesOf(<PublicArticle article={second} locale={LOCALE} preview={false} />)).toEqual([
      "public-picture-second",
    ]);
  });

  it("have no name twice where an article is linked to itself or to another twice", () => {
    const other = post("other");
    const article = post("first", [post("first"), other, other]);
    expect(namesOf(<PublicArticle article={article} locale={LOCALE} preview={false} />)).toEqual([
      "public-picture-first",
    ]);
  });

  it("have each their own name on the Plots page", () => {
    const onPlots = namesOf(<PublicPlots plots={plotsFixture} locale={LOCALE} />);
    expect(onPlots).toContain("public-plot-tomato-leaf-temperature");
    expect(new Set(onPlots).size).toBe(onPlots.length);
  });
});

function transition() {
  const skipTransition = vi.fn();
  return { skipTransition, ready: Promise.resolve(), finished: Promise.resolve() };
}

const setReducedMotion = (matches: boolean) =>
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  } as Partial<MediaQueryList> as MediaQueryList);

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "startViewTransition");
  Reflect.deleteProperty(document, "activeViewTransition");
});

describe("fadeTheme", () => {
  const start = vi.fn((update: () => void) => {
    update();
    return transition();
  });
  const allow = () =>
    Object.defineProperty(document, "startViewTransition", { value: start, configurable: true });

  beforeEach(() => {
    start.mockClear();
  });

  it("changes the theme inside one crossfade, and leaves nothing behind", async () => {
    allow();
    setReducedMotion(false);
    const change = vi.fn(() =>
      expect(document.documentElement).toHaveAttribute("data-public-theme-fade"),
    );
    fadeTheme(change);
    expect(start).toHaveBeenCalledOnce();
    expect(change).toHaveBeenCalledOnce();
    await act(async () => Promise.resolve());
    expect(document.documentElement).not.toHaveAttribute("data-public-theme-fade");
  });

  it.each([
    ["the visitor asks for less motion", true, allow],
    ["the browser knows no transitions", false, () => undefined],
  ])("changes it at once where %s", (_, isReduced, prepare) => {
    prepare();
    setReducedMotion(isReduced);
    const change = vi.fn();
    fadeTheme(change);
    expect(start).not.toHaveBeenCalled();
    expect(change).toHaveBeenCalledOnce();
  });
});

describe("PublicThemeToggle", () => {
  // Test files share one page, so the next file would start in dark mode.
  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.removeProperty("color-scheme");
  });

  it("applies the last of two quick presses, while the page still shows the first theme", () => {
    setReducedMotion(false);
    const waiting: (() => void)[] = [];
    Object.defineProperty(document, "startViewTransition", {
      value: (update: () => void) => {
        waiting.push(update);
        return transition();
      },
      configurable: true,
    });
    renderPublic(
      <ThemeProvider attribute="class" defaultTheme="light">
        <PublicThemeToggle />
      </ThemeProvider>,
    );
    const button = screen.getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);
    act(() => waiting.splice(0).forEach((update) => update()));
    expect(document.documentElement).not.toHaveClass("dark");

    fireEvent.click(button);
    act(() => waiting.splice(0).forEach((update) => update()));
    expect(document.documentElement).toHaveClass("dark");
  });
});

describe("usePressEndsTransition", () => {
  function Page({ onClick }: { onClick?: () => void }) {
    usePressEndsTransition();
    return (
      <div data-testid="around">
        <button onClick={onClick}>Next</button>
      </div>
    );
  }

  it("ends the change, and never clicks for the visitor", async () => {
    const running = transition();
    Object.defineProperty(document, "activeViewTransition", { value: running, configurable: true });
    const onClick = vi.fn();
    renderPublic(<Page onClick={onClick} />);
    document.elementFromPoint = () => screen.getByRole("button");

    fireEvent.pointerDown(screen.getByTestId("around"));
    await waitFor(() => expect(running.skipTransition).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByTestId("around"), { detail: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("lets a change that is still being prepared start first, or React reports an error", async () => {
    let start: () => void = () => undefined;
    const running = {
      ...transition(),
      ready: new Promise<void>((resolve) => {
        start = resolve;
      }),
    };
    Object.defineProperty(document, "activeViewTransition", { value: running, configurable: true });
    renderPublic(<Page />);

    fireEvent.pointerDown(screen.getByTestId("around"));
    await Promise.resolve();
    expect(running.skipTransition).not.toHaveBeenCalled();
    start();
    await waitFor(() => expect(running.skipTransition).toHaveBeenCalledOnce());
  });
});

describe("fade-theme.css", () => {
  const css = readFileSync(
    join(__dirname, "../../../../packages/ui/src/styles/fade-theme.css"),
    "utf8",
  );

  it("draws no change for a visitor who asks for less motion", () => {
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*::view-transition \{\s*display: none;/,
    );
  });

  it("draws no change on the platform", () => {
    expect(css).toMatch(/:root:not\(:has\(\.public-site\)\)::view-transition \{\s*display: none;/);
  });
});
