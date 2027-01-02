import { homeProductFixture } from "@/test/public-home-fixtures";
import { render } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { ProductScreen } from "./product-screen";
import styles from "./product-screen.module.css";

const product = homeProductFixture.product;
if (!product) throw new Error("The fixture has no product");
const { image, imageDark, imageNarrow, imageNarrowDark } = product;
const all = { image, imageDark, imageNarrow, imageNarrowDark, imageAlt: "A dashboard" };

/** Whether one of the element's classes hides it in a window this wide, in this theme. */
function isHidden(element: Element, width: number, isDark: boolean) {
  return [...element.classList].some((name) => {
    const conditions = name.split(":");
    if (conditions.pop() !== "hidden") return false;
    return conditions.every((condition) => {
      const [, side, limit] = /^(min|max)-\[(\d+)px\]$/.exec(condition) ?? [];
      if (side) return side === "min" ? width >= Number(limit) : width < Number(limit);
      if (condition === "dark" || condition === "not-dark")
        return isDark === (condition === "dark");
      throw new Error(`Unknown condition ${condition}`);
    });
  });
}

const nameOf = (element: Element) =>
  /dashboard-[a-z-]+/.exec(decodeURIComponent(element.getAttribute("src") ?? ""))?.[0];

function shownIn(
  screen: Partial<typeof all>,
  width: number,
  isDark: boolean,
  isBesideText = false,
) {
  const { container, unmount } = render(
    <ProductScreen
      screen={{ ...all, ...screen }}
      frame="panel"
      sizes="100vw"
      isBesideText={isBesideText}
    />,
  );
  const names = [...container.querySelectorAll("img")]
    .filter((picture) => !isHidden(picture, width, isDark))
    .map(nameOf);
  unmount();
  return names;
}

describe("ProductScreen", () => {
  // Wide light, wide dark, narrow light, narrow dark.
  it.each([
    ["everything", {}, ["light", "dark", "light-crop", "dark-crop"]],
    ["no light crop", { imageNarrow: null }, ["light", "dark", "light", "dark-crop"]],
    ["no dark crop", { imageNarrowDark: null }, ["light", "dark", "light-crop", "light-crop"]],
    ["no crops", { imageNarrow: null, imageNarrowDark: null }, ["light", "dark", "light", "dark"]],
    ["no dark window", { imageDark: null }, ["light", "light", "light-crop", "dark-crop"]],
    [
      "only the dark crop beside the light window",
      { imageDark: null, imageNarrow: null },
      ["light", "light", "light", "dark-crop"],
    ],
    [
      "only the light pictures",
      { imageDark: null, imageNarrowDark: null },
      ["light", "light", "light-crop", "light-crop"],
    ],
    [
      "only the light window",
      { imageDark: null, imageNarrow: null, imageNarrowDark: null },
      ["light", "light", "light", "light"],
    ],
  ])("shows one picture for each width and theme with %s", (_given, screen, expected) => {
    const [wideLight, wideDark, narrowLight, narrowDark] = expected.map((n) => [`dashboard-${n}`]);
    for (const width of [320, 390, 699]) {
      expect(shownIn(screen, width, false)).toEqual(narrowLight);
      expect(shownIn(screen, width, true)).toEqual(narrowDark);
    }
    for (const width of [700, 1000, 1149, 1440]) {
      expect(shownIn(screen, width, false)).toEqual(wideLight);
      expect(shownIn(screen, width, true)).toEqual(wideDark);
    }
    for (const width of [390, 1000, 1149]) {
      expect(shownIn(screen, width, false, true)).toEqual(narrowLight);
      expect(shownIn(screen, width, true, true)).toEqual(narrowDark);
    }
    for (const width of [700, 999, 1150]) {
      expect(shownIn(screen, width, false, true)).toEqual(wideLight);
      expect(shownIn(screen, width, true, true)).toEqual(wideDark);
    }
  });

  it.each([
    ["no crops", { imageNarrow: null, imageNarrowDark: null }, true, true],
    ["only a dark crop", { imageNarrow: null }, true, false],
    ["only a light crop", { imageNarrowDark: null }, false, false],
    ["both crops", {}, false, false],
  ])("enlarges a whole window on a phone only where it is shown: %s", (_given, screen, ...is) => {
    const { container } = render(
      <ProductScreen screen={{ ...all, ...screen }} frame="panel" sizes="100vw" />,
    );
    const frame = container.firstElementChild;
    expect(
      [styles.enlargedLight, styles.enlargedDark].map((c) => frame?.classList.contains(c)),
    ).toEqual(is);
  });
});
