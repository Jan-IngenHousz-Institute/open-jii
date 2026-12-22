/**
 * Copies the platform theme, packages/theme/src/theme.css, into the two forms
 * the phone needs: CSS variables for NativeWind and hex values for TypeScript.
 *
 *   node apps/mobile/scripts/generate-theme.mjs           write both files
 *   node apps/mobile/scripts/generate-theme.mjs --check   fail when one is stale
 *
 * Node built-ins only, so CI can run the check on a bare checkout.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const sourcePath = fileURLToPath(new URL("../../../packages/theme/src/theme.css", import.meta.url));
const cssPath = fileURLToPath(new URL("../src/shared/theme/theme.generated.css", import.meta.url));
const tsPath = fileURLToPath(new URL("../src/shared/theme/tokens.generated.ts", import.meta.url));

const ROOT_FONT_SIZE = 16;

const HEADER = [
  "Generated from packages/theme/src/theme.css. Do not edit.",
  "Change the value there, then run `node apps/mobile/scripts/generate-theme.mjs`.",
];

/** Declarations of every top-level block whose selector is exactly `selector`. */
export function readBlock(css, selector) {
  const declarations = {};
  let found = false;
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, name, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (name.trim().split(";").at(-1).trim() !== selector) continue;
    found = true;
    for (const [, key, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      declarations[key] = value.replace(/\s+/g, " ").trim();
    }
  }
  if (!found) throw new Error(`theme.css has no \`${selector}\` block`);
  return declarations;
}

function resolve(value, block, seen = []) {
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (!reference) return value;
  if (seen.includes(reference) || !(reference in block)) {
    throw new Error(`theme.css: cannot resolve ${value}`);
  }
  return resolve(block[reference], block, [...seen, reference]);
}

/** Opaque `oklch(L C H)` to sRGB hex. A color outside sRGB is an error: clipping would shift it. */
export function oklchToHex(value) {
  const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (!match) throw new Error(`theme.css: expected oklch(L C H), got ${value}`);
  const [lightness, chroma, hue] = match.slice(1).map(Number);
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const channels = linear.map((channel) => {
    const encoded = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    if (encoded < -0.002 || encoded > 1.002) {
      throw new Error(`theme.css: ${value} is outside sRGB and has no exact hex`);
    }
    return Math.round(Math.min(1, Math.max(0, encoded)) * 255);
  });
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** `var(--radius)` or `calc(var(--radius) ± Npx)`, in px. */
function radiusToPx(value, radius) {
  const base = /^([\d.]+)rem$/.exec(radius);
  const match = /^(?:calc\()?var\(--radius\)(?: ([+-]) ([\d.]+)px\))?$/.exec(value);
  if (!base || !match) throw new Error(`theme.css: cannot read radius ${value} of ${radius}`);
  const offset = match[2] ? Number(`${match[1]}${match[2]}`) : 0;
  return Number((Number(base[1]) * ROOT_FONT_SIZE + offset).toFixed(2));
}

/** The first real family name; the `var()` in front of it is a next/font hook. */
function fontName(value) {
  const family = value.split(",").find((part) => !part.trim().startsWith("var("));
  return family.trim().replace(/^"|"$/g, "");
}

/**
 * React Native picks a static face by name, and Android draws a fake bold when a
 * weight is set on top of one. So each weight class names a face, never a weight.
 */
function fontFaces(block) {
  const face = (value) => fontName(value).replaceAll(" ", "");
  const sans = face(block["--font-sans"]);
  return {
    sans: `${sans}-Regular`,
    normal: `${sans}-Regular`,
    medium: `${sans}-Medium`,
    semibold: `${sans}-SemiBold`,
    bold: `${sans}-Bold`,
    mono: `${face(block["--font-mono"])}-Regular`,
  };
}

const camelCase = (name) => name.replace(/-(\w)/g, (_, character) => character.toUpperCase());

export function readTheme(css) {
  const blocks = { light: readBlock(css, ":root"), dark: readBlock(css, ".dark") };
  const theme = readBlock(css, "@theme inline");

  const colorNames = Object.keys(theme)
    .filter((key) => key.startsWith("--color-"))
    .map((key) => {
      const name = key.slice("--color-".length);
      if (theme[key] !== `var(--${name})`) throw new Error(`theme.css: unexpected ${key}`);
      return name;
    });
  const colorsOf = (block) =>
    Object.fromEntries(
      colorNames.map((name) => [name, oklchToHex(resolve(`var(--${name})`, block))]),
    );

  for (const shared of ["--radius", "--font-sans", "--font-mono"]) {
    if (blocks.light[shared] !== blocks.dark[shared]) {
      throw new Error(`theme.css: ${shared} differs between modes, which the phone cannot show`);
    }
  }

  return {
    light: colorsOf(blocks.light),
    dark: colorsOf(blocks.dark),
    radius: Object.fromEntries(
      Object.keys(theme)
        .filter((key) => key.startsWith("--radius-"))
        .map((key) => [
          key.slice("--radius-".length),
          radiusToPx(theme[key], blocks.light["--radius"]),
        ]),
    ),
    flatShadows: ["2xs", "xs", "sm"].filter((size) => blocks.light[`--shadow-${size}`] === "none"),
    fonts: fontFaces(blocks.light),
  };
}

export function renderCss(theme) {
  const variables = (colors, indent) =>
    Object.entries(colors).map(([name, hex]) => `${indent}--${name}: ${hex};`);
  return [
    `/* ${HEADER.join("\n * ")} */`,
    ":root {",
    ...variables(theme.light, "  "),
    "}",
    "",
    "@media (prefers-color-scheme: dark) {",
    "  :root {",
    ...variables(theme.dark, "    "),
    "  }",
    "}",
    "",
    "@theme inline {",
    "  --color-*: initial;",
    ...Object.keys(theme.light).map((name) => `  --color-${name}: var(--${name});`),
    "",
    "  --radius-*: initial;",
    ...Object.entries(theme.radius).map(([name, px]) => `  --radius-${name}: ${px}px;`),
    "",
    ...theme.flatShadows.map((size) => `  --shadow-${size}: none;`),
    "",
    "  --font-*: initial;",
    "  --font-weight-*: initial;",
    ...Object.entries(theme.fonts).map(([name, face]) => `  --font-${name}: "${face}";`),
    "}",
    "",
  ].join("\n");
}

export function renderTypeScript(theme) {
  const colors = (values) =>
    Object.entries(values).map(([name, hex]) => `    ${camelCase(name)}: "${hex}",`);
  return [
    ...HEADER.map((line) => `// ${line}`),
    "export const themeColors = {",
    "  light: {",
    ...colors(theme.light),
    "  },",
    "  dark: {",
    ...colors(theme.dark),
    "  },",
    "} as const;",
    "",
    "export const themeRadius = {",
    ...Object.entries(theme.radius).map(([name, px]) => `  ${name}: ${px},`),
    "} as const;",
    "",
    "export const themeFonts = {",
    ...Object.entries(theme.fonts).map(([name, face]) => `  ${name}: "${face}",`),
    "} as const;",
    "",
  ].join("\n");
}

function main() {
  const theme = readTheme(readFileSync(sourcePath, "utf8"));
  const outputs = [
    [cssPath, renderCss(theme)],
    [tsPath, renderTypeScript(theme)],
  ];

  if (!process.argv.includes("--check")) {
    for (const [path, content] of outputs) writeFileSync(path, content);
    return;
  }

  const readOrEmpty = (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  const stale = outputs.filter(([path, content]) => readOrEmpty(path) !== content);
  for (const [path] of stale) {
    console.error(
      `${relative(repoRoot, path)} does not match packages/theme/src/theme.css. Run \`node apps/mobile/scripts/generate-theme.mjs\` and commit the result.`,
    );
  }
  if (stale.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
