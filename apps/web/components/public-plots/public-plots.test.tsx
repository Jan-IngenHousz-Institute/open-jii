import { week } from "@/lib/public-plots/plot-data";
import { renderPublic, serverMarkup } from "@/test/public-site";
import { act, fireEvent, screen, within } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FlashChart } from "./flash-chart";
import { HourlyReadings } from "./hourly-readings";
import { linePath } from "./plot-panel";
import { spreadDots, TomatoChart } from "./tomato-chart";
import { WeekChart } from "./week-chart";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

/** Gives the plot a size, which jsdom does not: 1064 px wide leaves 1000 px of time axis. */
function sizedPlot() {
  const plot = screen.getByRole("img");
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1064, 470));
  return plot;
}

const xOfHour = (index: number) => 56 + week.hours[index].x * 1000;
const reading = () => screen.getByRole("status").textContent;

afterEach(() => {
  window.location.hash = "";
});

describe("the plots without scripts", () => {
  it("draws both lines of the week and leaves out the slider, which would do nothing", () => {
    const page = serverMarkup(<WeekChart locale="en-US" />);
    const lines = [...page.querySelectorAll("path")].map((path) => path.getAttribute("d") ?? "");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.match(/[ML]/g)).toHaveLength(week.hours.length);
      expect(line.match(/M/g)).toHaveLength(week.days.length);
    }
    expect(page.querySelector("input, circle")).toBeNull();
    expect(page.textContent).toContain("26 Sep");
  });

  it("draws the flash and every tomato plant", () => {
    const flash = serverMarkup(<FlashChart locale="en-US" />);
    expect(flash.querySelector("path")?.getAttribute("d")?.match(/[ML]/g)).toHaveLength(179);
    expect(flash.textContent).toContain("flash, 0.85 s");

    for (const size of ["tile", "full"] as const) {
      const tomato = serverMarkup(<TomatoChart size={size} locale="en-US" />);
      expect(tomato.querySelectorAll("circle")).toHaveLength(69);
      expect(tomato.textContent).toContain("watered again");
    }
  });

  it("keeps every hourly value in a table", () => {
    const page = serverMarkup(<HourlyReadings locale="en-US" />);
    expect(page.querySelectorAll("tbody tr")).toHaveLength(week.hours.length);
  });
});

describe("where the values are drawn", () => {
  const percentOf = (node: Element, attribute: string) =>
    Number.parseFloat(node.getAttribute(attribute) ?? "");

  it("puts high and low light and yield where the axis says they are", () => {
    const page = serverMarkup(<WeekChart locale="en-US" />);
    const [light, psiiYield] = [...page.querySelectorAll("path")].map((path) =>
      (path.getAttribute("d") ?? "")
        .split(/[ML]/)
        .slice(1)
        .map((point) => Number(point.split(" ")[1]) / 10),
    );
    const labelAt = (label: string) => {
      const tick = [...page.querySelectorAll("text")].find((text) => text.textContent === label);
      if (!tick) throw new Error(`No ${label} on the axis`);
      return percentOf(tick, "y");
    };
    const between = (value: number, [low, high]: [string, string]) => {
      const [from, to] = [low, high].map((label) => Number(label.replace(",", "")));
      return labelAt(low) + ((value - from) / (to - from)) * (labelAt(high) - labelAt(low));
    };

    // Up on the page is a smaller number.
    expect(labelAt("1,000")).toBeLessThan(labelAt("0"));
    expect(labelAt("0.8")).toBeLessThan(labelAt("0.4"));
    const byLight = week.hours.map((_, index) => index);
    byLight.sort((a, b) => week.hours[a].light - week.hours[b].light);
    for (const index of [byLight[0], byLight[byLight.length - 1]]) {
      const hour = week.hours[index];
      expect(light[index]).toBeCloseTo(between(hour.light, ["0", "1,000"]), 0);
      expect(psiiYield[index]).toBeCloseTo(between(hour.psiiYield, ["0.4", "0.8"]), 0);
    }
  });

  // The narrowest and lowest frames of the pages: a tile at 900 px, and the full plot at 320 px.
  it.each([
    ["tile", 193, 142],
    ["full", 242, 342],
  ] as const)("keeps all 69 plants of the %s plot apart", (size, width, height) => {
    const page = serverMarkup(<TomatoChart size={size} locale="en-US" />);
    const dots = [...page.querySelectorAll("circle")].map((dot) => ({
      x:
        (percentOf(dot, "cx") / 100) * width +
        Number(/translate\((\S+)/.exec(dot.getAttribute("transform") ?? "")?.[1]),
      y: (percentOf(dot, "cy") / 100) * height,
      r: Number(dot.getAttribute("r")),
    }));
    expect(dots).toHaveLength(69);
    const gaps = dots.flatMap((a, index) =>
      dots.slice(index + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r),
    );
    expect(Math.min(...gaps)).toBeGreaterThan(0.4);
  });
});

describe("the plots for a screen reader", () => {
  it("describes each in a sentence with its own numbers", () => {
    renderPublic(
      <>
        <FlashChart locale="en-US" />
        <WeekChart locale="en-US" />
        <TomatoChart size="full" locale="en-US" />
      </>,
    );
    const [flash, days, tomato] = screen
      .getAllByRole("img")
      .map((plot) => plot.getAttribute("aria-label"));
    expect(flash).toContain("a flash of 0.85 seconds");
    expect(flash).toContain("an estimated 53% of the light");
    expect(days).toContain("On all eight days");
    expect(tomato).toContain("on three days in July 2022");
    expect(tomato).toContain("minus 3.6 on 21 July");
    for (const description of [flash, days, tomato]) expect(description).not.toMatch(/[{}]/);
  });
});

describe("WeekChart", () => {
  it("starts at the hour of the single flash", () => {
    renderPublic(<WeekChart locale="en-US" />);
    expect(reading()).toBe(
      "28 Sep, 13:00: light 503 µmol m⁻² s⁻¹, yield of photosystem II 0.50, leaf 21.0 °C, 799 sensors",
    );
  });

  it("reads the hour the slider is moved to and says it in words", () => {
    renderPublic(<WeekChart locale="en-US" />);
    const slider = screen.getByRole("slider", { name: "Choose an hour" });
    expect(slider).toHaveAttribute("max", String(week.hours.length - 1));

    fireEvent.change(slider, { target: { value: "0" } });
    expect(reading()).toMatch(/^26 Sep, 07:00: /);
    expect(slider.getAttribute("aria-valuetext")).toMatch(
      /^26 Sep, 07:00: light \d+ micromoles per square meter per second/,
    );
  });

  it("builds no formatter anew while the slider moves", () => {
    renderPublic(<WeekChart locale="en-US" />);
    const slider = screen.getByRole("slider");
    const numbers = vi.spyOn(Intl, "NumberFormat");
    const dates = vi.spyOn(Intl, "DateTimeFormat");
    fireEvent.change(slider, { target: { value: "5" } });
    expect(numbers).not.toHaveBeenCalled();
    expect(dates).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("reads the hour that is tapped", () => {
    renderPublic(<WeekChart locale="en-US" />);
    fireEvent.click(sizedPlot(), { clientX: xOfHour(90) });
    expect(screen.getByRole("slider")).toHaveValue("90");
  });

  it("follows a mouse but not a finger scrolling past", () => {
    renderPublic(<WeekChart locale="en-US" />);
    const plot = sizedPlot();
    const move = (pointerType: string, index: number) => {
      const event = new MouseEvent("pointermove", { bubbles: true, clientX: xOfHour(index) });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      fireEvent(plot, event);
    };
    move("touch", 10);
    expect(screen.getByRole("slider")).toHaveValue(String(week.flashHour));
    move("mouse", 10);
    expect(screen.getByRole("slider")).toHaveValue("10");
  });
});

describe("HourlyReadings", () => {
  it("has each value of an hour under its own heading", () => {
    const page = serverMarkup(<HourlyReadings locale="en-US" />);
    const cells = (row: Element | null | undefined) =>
      [...(row?.children ?? [])].map((cell) => cell.textContent);
    const row = [...page.querySelectorAll("tbody tr")].find((candidate) =>
      candidate.textContent.startsWith("28 Sep, 13:00"),
    );
    expect(cells(page.querySelector("thead tr"))).toEqual([
      "Hour",
      "Light (PAR, µmol m⁻² s⁻¹)",
      "Yield of photosystem II",
      "Leaf temperature (°C)",
      "Sensors",
    ]);
    expect(cells(row)).toEqual(["28 Sep, 13:00", "503", "0.504", "21.0", "799"]);
  });

  it("names its columns and can be scrolled with the keyboard", () => {
    renderPublic(<HourlyReadings locale="en-US" />);
    const region = screen.getByRole("region", { name: "Hourly readings", hidden: true });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getAllByRole("columnheader", { hidden: true })).toHaveLength(5);
  });

  it("stays closed until a link leads to it", () => {
    const { container } = renderPublic(<HourlyReadings locale="en-US" />);
    expect(container.querySelector("details")).not.toHaveAttribute("open");

    window.location.hash = "#hourly-readings";
    act(() => {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(container.querySelector("details")).toHaveAttribute("open");
  });

  it("is open when the page is opened at its address", () => {
    window.location.hash = "#hourly-readings";
    const { container } = renderPublic(<HourlyReadings locale="en-US" />);
    expect(container.querySelector("details")).toHaveAttribute("open");
  });
});

describe("drawing helpers", () => {
  it("lifts the pen where a line starts", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 1 },
      { x: 1, y: 0.5, startsLine: true },
    ];
    expect(linePath(points)).toBe("M0.0 0.0L500.0 1000.0M1000.0 500.0");
  });

  it("moves only the dots that would cover each other", () => {
    expect(spreadDots([-1, -4, -7], 4, 342)).toEqual([0, 0, 0]);
    expect(spreadDots([-4, -4, -4], 4, 342)).toEqual([0, 8.5, -8.5]);
  });
});
