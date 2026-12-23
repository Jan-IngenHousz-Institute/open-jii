import { beforeEach, describe, expect, it, vi } from "vitest";
import { isPageToCome } from "~/components/navigation/public-navigation-links";

import { loadLivePages } from "./live-pages";
import { loadPublicAssistant } from "./public-assistant/load-public-assistant";
import { isPublicSiteLaunched } from "./public-home/load-public-home";
import { loadPublicPlots } from "./public-plots/load-public-plots";
import { loadPublicProduct } from "./public-product/load-public-product";

vi.mock("./public-assistant/load-public-assistant", () => ({ loadPublicAssistant: vi.fn() }));
vi.mock("./public-home/load-public-home", () => ({ isPublicSiteLaunched: vi.fn() }));
vi.mock("./public-plots/load-public-plots", () => ({ loadPublicPlots: vi.fn() }));
vi.mock("./public-product/load-public-product", () => ({ loadPublicProduct: vi.fn() }));

beforeEach(() => {
  vi.mocked(isPublicSiteLaunched).mockResolvedValue(true);
  vi.mocked(loadPublicProduct).mockResolvedValue({} as never);
  vi.mocked(loadPublicPlots).mockResolvedValue({ plotIds: ["barley-week"] } as never);
  vi.mocked(loadPublicAssistant).mockResolvedValue({} as never);
});

describe("loadLivePages", () => {
  it("lists the pages of the launch that lead somewhere", async () => {
    expect(await loadLivePages("en-US")).toEqual(["/product", "/plots", "/assistant"]);
    vi.mocked(loadPublicProduct).mockResolvedValue(null);
    vi.mocked(loadPublicPlots).mockResolvedValue(null);
    expect(await loadLivePages("en-US")).toEqual(["/assistant"]);
  });

  it("knows of none before the launch, and asks for nothing more", async () => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValue(false);
    vi.mocked(loadPublicPlots).mockClear();
    expect(await loadLivePages("en-US")).toEqual([]);
    expect(loadPublicPlots).not.toHaveBeenCalled();
  });

  it("counts a page as not live when Contentful cannot be read and nothing is known", async () => {
    vi.mocked(loadPublicPlots).mockRejectedValue(new Error("Contentful 500"));
    expect(await loadLivePages("de-DE")).toEqual(["/product", "/assistant"]);
  });

  it("keeps the last answer for the one page that Contentful does not answer for", async () => {
    vi.mocked(loadPublicProduct).mockResolvedValue(null);
    await loadLivePages("nl-NL");
    vi.useFakeTimers();
    vi.mocked(loadPublicProduct).mockReturnValue(new Promise(() => undefined));
    vi.mocked(loadPublicPlots).mockReturnValue(new Promise(() => undefined));
    vi.mocked(loadPublicAssistant).mockResolvedValue(null);
    const pages = loadLivePages("nl-NL");
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    expect(await pages).toEqual(["/plots"]);
  });
});

describe("isPageToCome", () => {
  it.each([
    ["/en-US/plots", true],
    ["/de-DE/plots/?from=menu#barley", true],
    ["/en-US/product", false],
    ["/en-US/blog/plots", false],
    ["/en-US/plotting", false],
    ["/en-US", false],
    ["https://example.org/plots", false],
    ["", false],
  ])("%s: %s", (href, expected) => {
    expect(isPageToCome(href, ["/product"])).toBe(expected);
  });
});
