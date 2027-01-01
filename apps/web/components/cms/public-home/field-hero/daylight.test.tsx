import { heroFixture } from "@/test/public-home-fixtures";
import { matchMediaQueries, renderPublic, serverMarkup } from "@/test/public-site";
import { act, fireEvent, screen, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FieldHero } from "./field-hero";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
const decoded: HTMLImageElement[] = [];

function mockDecode(result: (image: HTMLImageElement) => Promise<void>) {
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    value(this: HTMLImageElement) {
      decoded.push(this);
      return result(this);
    },
  });
}

const frame = (image: HTMLImageElement) => image.src.split("/").pop();

describe("the visitor's sun", () => {
  const ask = vi.fn();
  let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;

  // Without a known time zone the place is on the equator at the clock's own longitude, so these
  // tests see the same sun on every computer: up from about 6:00 to 18:00.
  function visitAt(hour: number, minute: number, timeZone = "Etc/Unknown", hero = heroFixture) {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone,
    } as Intl.ResolvedDateTimeFormatOptions);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, hour, minute) });
    return renderPublic(<FieldHero locale="en-US" hero={hero} />);
  }

  beforeEach(() => {
    matchMediaQueries("prefers-reduced-motion");
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof seen) {
          seen = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: ask },
    });
    mockDecode(() => Promise.resolve());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(ask).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "geolocation");
    decoded.length = 0;
    if (originalDecode) Object.defineProperty(HTMLImageElement.prototype, "decode", originalDecode);
    else Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  });

  it("is not claimed by the server or while data saving is on", () => {
    const hero = <FieldHero locale="en-US" hero={heroFixture} />;
    const server = serverMarkup(hero);
    matchMediaQueries("prefers-reduced-data");
    renderPublic(hero);
    for (const page of [server, document.body]) {
      expect(page).toHaveTextContent(/about 49% .* Measured at 12:00 on 28 September 2026\./);
      expect(page).not.toHaveTextContent(/where you are|stage of the day/);
      expect(page.querySelector("input")).toBeNull();
    }
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(decoded).toHaveLength(0);
  });

  it("waits for the first picture, then moves to the visitor's time once", async () => {
    matchMediaQueries();
    let finish: (() => void) | undefined;
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mockDecode((image) => (image.isConnected ? ready : Promise.resolve()));
    visitAt(15, 5);
    expect(decoded).toEqual([screen.getByRole("img")]);
    act(() => seen?.([{ isIntersecting: true }]));
    finish?.();
    await waitFor(() => expect(decoded.length).toBeGreaterThan(2));
    // The mask first, then where the move ends and one picture an hour on the way.
    expect(decoded.slice(1).map(frame)).toEqual([
      "mask.webp",
      "1630.avif",
      "1300.avif",
      "1400.avif",
      "1500.avif",
      "1600.avif",
    ]);
    expect(screen.queryByText(/where you are/)).toBeNull();
    const slider = await screen.findByRole("slider", undefined, { timeout: 4000 });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/^15:05 where you are\./),
    );
    expect(screen.getByText("15:05 where you are")).toBeVisible();
    expect(screen.getByText(/stage of the day, 16:[23]0 on 28 September 2026/)).toBeVisible();
  });

  it("shows the real sun at once with reduced motion, and names measured and estimated numbers", async () => {
    mockDecode((image) => (image.srcset ? new Promise<void>(() => undefined) : Promise.resolve()));
    visitAt(15, 5);
    const slider = await screen.findByRole("slider", { name: "Move the sun through your day" });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringMatching(/^15:05 where you are/));
    expect(decoded.slice(1, 3).map(frame)).toEqual(["mask.webp", "1630.avif"]);
    fireEvent.change(slider, { target: { value: "5.5" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(
        /where you are\. .* used about \d+% .*\. Estimated .* 12:30 on 28\sSeptember\s2026\.$/,
      ),
    );
    await waitFor(() => expect(decoded.map(frame)).toContain("1230.avif"));
    const loadsDetail = (image: HTMLImageElement) => image.srcset.includes("1230-3200.avif 3200w");
    expect(decoded.some(loadsDetail)).toBe(false);
    await waitFor(() => expect(decoded.some(loadsDetail)).toBe(true));
    const detail = decoded.findLast(loadsDetail);
    fireEvent.change(slider, { target: { value: "6" } });
    expect(screen.getByText(/^Measured at this stage of the day, 13:00/)).toBeVisible();
    expect(detail?.hasAttribute("srcset")).toBe(false);
  });

  it.each([
    ["with reduced motion", true],
    ["with the opening switched off", false],
  ])("follows the clock on a page that stays open, %s", async (_name, isReduced) => {
    if (!isReduced) matchMediaQueries();
    const hero = { ...heroFixture, openingPlaysByItself: isReduced };
    const setTick = vi.spyOn(window, "setInterval");
    visitAt(15, 5, "Etc/Unknown", hero);
    await screen.findByText("15:05 where you are");
    vi.setSystemTime(new Date(2026, 11, 22, 17, 5));
    const tick = setTick.mock.calls.find(([, every]) => every === 60_000)?.[0] as () => void;
    act(() => tick());
    expect(await screen.findByText("17:05 where you are")).toBeVisible();
  });

  it("says why the field is dark, and how to bring the sun up", async () => {
    visitAt(19, 0);
    const slider = await screen.findByRole("slider");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "It is 19:00 where you are, and the sun is down. Drag it up, or use the arrow keys. Photosystem II used about 66% of the light it absorbed. Measured at 19:00 on 28\u00a0September\u00a02026.",
    );
    fireEvent.change(slider, { target: { value: "11.5" } });
    expect(screen.queryByText(/the sun is down/)).toBeNull();
    expect(screen.getByText(/^17:\d\d where you are$/)).toBeVisible();
  });

  it("does not offer to bring up a sun that stays down all day", async () => {
    visitAt(12, 0, "Arctic/Longyearbyen");
    const slider = await screen.findByRole("slider");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/^The sun stays down all day where you are\. Photosystem/),
    );
    expect(screen.queryByText(/Drag it up/)).toBeNull();
  });

  it.each([
    { screen: "a laptop", width: 1728, picture: 1728, mask: "mask-3200.webp", largest: false },
    { screen: "a tall window", width: 1120, picture: 2240, mask: "mask-3200.webp", largest: false },
    { screen: "a 5K screen", width: 2560, picture: 2560, mask: "mask-5120.webp", largest: true },
  ])("offers the largest picture on $screen: $largest", async (screenSize) => {
    const { width, picture, mask, largest } = screenSize;
    vi.stubGlobal("devicePixelRatio", 2);
    vi.stubGlobal("innerWidth", width);
    vi.spyOn(HTMLImageElement.prototype, "clientWidth", "get").mockReturnValue(picture);
    visitAt(15, 5);
    await screen.findByRole("slider");
    expect(document.querySelector("picture")?.innerHTML).not.toContain("5120");
    expect(decoded.map(frame)).toContain(mask);
    await waitFor(() => expect(decoded.at(-1)?.srcset).toContain("1630-3200.avif 3200w"));
    expect(decoded.at(-1)?.srcset.includes("1630-5120.avif 5120w")).toBe(largest);
  });

  it("uses the portrait camera on a phone", async () => {
    matchMediaQueries("max-width: 960px", "prefers-reduced-motion");
    visitAt(15, 5);
    await screen.findByRole("slider");
    const picture = screen.getByRole("img").closest("picture");
    expect(picture?.querySelector("source")?.srcset).toContain("1200-m-1200.avif 1200w");
    expect(decoded.slice(1, 3).map(frame)).toEqual(["mask-m.webp", "1630-m.avif"]);
    await waitFor(() => expect(decoded.at(-1)?.srcset).toContain("1630-m-830.avif 830w"));
  });

  it.each(["mask.webp", "1630.avif"])("stays at noon when %s is missing", async (missing) => {
    mockDecode((image) =>
      image.src.endsWith(missing) ? Promise.reject(new Error("Missing")) : Promise.resolve(),
    );
    visitAt(15, 5);
    await waitFor(() => expect(decoded.map(frame)).toContain(missing));
    await act(() => Promise.resolve());
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByText("Measured at 12:00 on 28 September 2026.")).toBeVisible();
  });
});
