import type { Page } from "@playwright/test";
import type { AxeResults } from "axe-core";

// axe deliberately leaves gradients, pseudo-elements and clipped virtual rows
// incomplete. Resolve their actual CSS paints independently, without changing
// the page or suppressing an axe rule. Canvas applies Chromium's sRGB gamut map.
export async function inspectIncompleteContrast(page: Page, result: AxeResults) {
  const targets = result.incomplete
    .filter(({ id }) => id === "color-contrast")
    .flatMap(({ nodes }) =>
      nodes.map(({ target }) => {
        if (target.length !== 1 || typeof target[0] !== "string") {
          throw new Error("Contrast inspection requires a single document target");
        }
        return target[0];
      }),
    );
  return page.evaluate((selectors) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("No color canvas");
    interface Color {
      rgb: number[];
      alpha: number;
      label: string;
    }
    const color = (css: string): Color => {
      if (!CSS.supports("color", css)) throw new Error(`Unsupported color ${css}`);
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return { rgb: [r, g, b], alpha: a / 255, label: css };
    };
    const root = getComputedStyle(document.documentElement);
    const names = [
      "background",
      "foreground",
      "card",
      "card-foreground",
      "popover",
      "popover-foreground",
      "primary",
      "primary-foreground",
      "secondary",
      "secondary-foreground",
      "muted",
      "muted-foreground",
      "accent",
      "accent-foreground",
      "destructive",
      "destructive-foreground",
      "brand-chrome",
      "brand-chrome-foreground",
      "brand-accent",
      "input",
      "color-slate-900",
      "color-slate-700",
      "color-slate-300",
      "color-white",
    ];
    const tokens = names.flatMap((name) => {
      const value = root.getPropertyValue(`--${name}`).trim();
      return value ? [{ name, ...color(value) }] : [];
    });
    const label = (c: Color) =>
      tokens.find((t) => t.rgb.every((v, i) => v === c.rgb[i]) && t.alpha === c.alpha)?.name ||
      c.label;
    const blend = (front: Color, back: Color): Color => ({
      rgb: front.rgb.map((v, i) => v * front.alpha + back.rgb[i] * (1 - front.alpha)),
      alpha: 1,
      label: front.alpha === 1 ? label(front) : `${label(front)} over ${back.label}`,
    });
    const luminance = (rgb: number[]) =>
      rgb
        .map((v) => v / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: Color, b: Color) => {
      const x = luminance(a.rgb),
        y = luminance(b.rgb);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    return selectors.map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing contrast target ${selector}`);
      const style = getComputedStyle(element);
      const ancestors: Element[] = [];
      for (let parent: Element | null = element; parent; parent = parent.parentElement)
        ancestors.unshift(parent);
      let backgrounds = [color("white")];
      for (const parent of ancestors) {
        const paint = getComputedStyle(parent);
        const fill = color(paint.backgroundColor);
        if (fill.alpha)
          backgrounds = (fill.alpha === 1 ? backgrounds.slice(0, 1) : backgrounds).map((back) =>
            blend(fill, back),
          );
        if (paint.backgroundImage !== "none") {
          if (
            !paint.backgroundImage.startsWith("linear-gradient(") ||
            / in (?!oklab,)/.test(paint.backgroundImage) ||
            paint.backgroundImage.match(/gradient\(/g)?.length !== 1
          )
            throw new Error(`Unsupported image: ${paint.backgroundImage}`);
          const stops = paint.backgroundImage.match(/(?:oklch|oklab|rgba?|color)\([^)]*\)/g);
          if (!stops || stops.length < 2)
            throw new Error(`Unsupported gradient ${paint.backgroundImage}`);
          // Modern OKLCH stops default to Oklab interpolation (CSS Color 4).
          // Refuse legacy defaults or other interpolation spaces instead of
          // guessing when a future component introduces another paint.
          if (
            !paint.backgroundImage.includes("in oklab,") &&
            stops.some((stop) => !stop.startsWith("okl"))
          )
            throw new Error(`Unreviewed gradient interpolation ${paint.backgroundImage}`);
          const gradient: Color[] = [];
          for (let i = 1; i < stops.length; i++) {
            for (let step = 0; step <= 256; step++) {
              const sample = color(
                `color-mix(in oklab, ${stops[i - 1]} ${(step / 256) * 100}%, ${stops[i]})`,
              );
              sample.label = `${label(color(stops[i - 1]))} → ${label(color(stops[i]))} gradient`;
              gradient.push(sample);
            }
          }
          backgrounds = backgrounds.flatMap((back) => gradient.map((front) => blend(front, back)));
        }
      }
      const foreground = color(style.color);
      const measurements = backgrounds.map((back) => ({
        ratio: ratio(blend(foreground, back), back),
        background: back.label,
      }));
      const worst = measurements.reduce((a, b) => (a.ratio < b.ratio ? a : b));
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.6667 && Number.parseInt(style.fontWeight, 10) >= 700);
      return {
        selector,
        foreground: label(foreground),
        ...worst,
        required: large ? 3 : 4.5,
        decorations: ancestors.flatMap((node) =>
          ["::before", "::after"].flatMap((pseudo) => {
            const paint = getComputedStyle(node, pseudo);
            return paint.content !== "none" &&
              paint.content !== "normal" &&
              (color(paint.backgroundColor).alpha > 0 || paint.backgroundImage !== "none")
              ? [
                  {
                    element: node.tagName,
                    pseudo,
                    color: paint.backgroundColor,
                    image: paint.backgroundImage,
                    matchesBackground:
                      paint.backgroundImage === "none" &&
                      backgrounds.every((back) =>
                        color(paint.backgroundColor).rgb.every((v, i) => v === back.rgb[i]),
                      ),
                  },
                ]
              : [];
          }),
        ),
        opacity: ancestors
          .map((node) => getComputedStyle(node).opacity)
          .filter((value) => value !== "1"),
      };
    });
  }, targets);
}
