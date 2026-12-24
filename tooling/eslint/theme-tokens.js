import css from "@eslint/css";
import reactHooks from "eslint-plugin-react-hooks";
import { readFileSync } from "node:fs";
import * as tseslint from "typescript-eslint";

/**
 * Guard for the token-only theme contract: colour lives in the `:root`/`.dark`
 * blocks of `packages/theme/src/theme.css`, and a class string that names one
 * directly escapes it. It does not read colour values elsewhere: a literal
 * colour in a CSS declaration, in `style={{…}}` or in a class string of a
 * `.ts` or `.js` file passes.
 *
 * Matched against string literals and template chunks rather than parsed class
 * lists, so the patterns are permissive about what precedes the utility.
 * `\x2f` is a literal `/`, escaped so the sources can sit inside an esquery
 * selector's `/`-delimited regex.
 */

/** Variant chain / `!` / string boundary in front of the utility. */
const BEFORE = "(?:^|[\\s\"'`:!])";

/** Utility prefixes that take a colour. */
const UTILITY =
  "(?:bg|text|border(?:-[trblsexy]{1,2})?|(?:inset-)?ring(?:-offset)?|outline|divide(?:-[xy])?|from|via|to|fill|stroke|shadow|accent|caret|placeholder|decoration)-";

/** Optional `/50` opacity modifier, and no further word character. */
const AFTER = "(?:\\x2f\\d{1,3})?(?![\\w-])";

/**
 * Every hue, not just the greys. Covering only the neutrals let ~40 status-
 * carrying `amber-*`/`emerald-*`/`red-*` pairs through.
 */
const PALETTE_HUES =
  "(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)";

// Include Tailwind aliases as well as the variables in :root and .dark.
const theme = readFileSync(new URL("../../packages/theme/src/theme.css", import.meta.url), "utf8");
const tokens = new Set(Array.from(theme.matchAll(/^\s*--([\w-]+):/gm), ([, name]) => name));
const contract = `--(?:${[...tokens].join("|")}|font-[\\w-]+)`;
const contractMessage = "Define theme variables only in packages/theme/src/theme.css.";
const fontMessage =
  "Use font-sans or font-mono and load the shared fonts from @repo/theme/fonts/*.";

/**
 * @typedef {object} ThemeClassPattern
 * @property {string} id
 * @property {string} source regex source, usable with `new RegExp(source, "g")`
 * @property {string} message
 */

/** @type {ThemeClassPattern[]} */
export const themeClassPatterns = [
  {
    id: "font-family",
    source: `${BEFORE}(?:font-\\[(?![0-9])|\\[font-family:)`,
    message: fontMessage,
  },
  {
    id: "token-override",
    source: `${contract}\\s*:`,
    message: contractMessage,
  },
  {
    id: "arbitrary-color",
    source: `${BEFORE}${UTILITY}\\[(?:#[0-9a-fA-F]{3,8}|(?:ok)?lch\\(|(?:ok)?lab\\(|hsla?\\(|rgba?\\(|color-mix\\()`,
    message:
      "Arbitrary colour value in a class string. Use a theme token (bg-card, text-muted-foreground, …) so the theme stays swappable from theme.css.",
  },
  {
    id: "palette-literal",
    source: `${BEFORE}${UTILITY}(?:white|black|${PALETTE_HUES}-(?:50|\\d{2,3}))${AFTER}`,
    message:
      "Raw palette literal in a class string. Use a theme token (bg-background, bg-card, text-muted-foreground, border-border, …) instead.",
  },
  {
    id: "dissolved-family",
    source: `${BEFORE}${UTILITY}(?:jii-[a-z-]+|surface(?:-(?:light|dark|foreground))?|quaternary(?:-(?:light|dark))?|highlight(?:-(?:light|dark|foreground))?|tertiary(?:-foreground)?|badge(?:-[a-z]+)?)${AFTER}`,
    message:
      "This colour family no longer exists. It was declared in tailwind.config.ts and has been dissolved into theme.css. Map it onto a contract token, or onto a --status-* token for status badges.",
  },
];

/** Regex sources are `/`-free by construction, so no escaping is needed here. */
const selectorRegex = (source) => `/${source}/`;

/**
 * For a package that lints with the theme guard alone: ESLint errors on an
 * inline disable naming a rule it cannot resolve, and merely registering the
 * plugin trades that for an unused-directive warning — so the rule runs, at
 * `warn`. Exported here so the consumer needs no new devDependency.
 *
 * @type {Awaited<import('typescript-eslint').Config>}
 */
export const reactHooksDirectives = [
  {
    files: ["**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/no-deriving-state-in-effects": "error",
    },
  },
];

/** @param {ThemeClassPattern[]} patterns */
function classSelectors(patterns) {
  return patterns.flatMap(({ source, message }) => [
    { selector: `Literal[value=${selectorRegex(source)}]`, message },
    { selector: `TemplateElement[value.cooked=${selectorRegex(source)}]`, message },
  ]);
}

// packages/theme owns the font loaders and token declarations. The UI components
// use the same class guard as the apps.
const classes = classSelectors(themeClassPatterns);
/** @type {Awaited<import('typescript-eslint').Config>} */
export const themeClassGuard = [
  {
    files: ["**/*.{jsx,tsx}"],
    languageOptions: { parser: tseslint.parser },
    rules: { "no-restricted-syntax": ["error", ...classes] },
  },
];

const declarations = [
  {
    selector: `ObjectExpression > Property[key.value=/^${contract}$/], CallExpression[callee.property.name=setProperty][arguments.0.value=/^${contract}$/]`,
    message: contractMessage,
  },
  {
    selector: "ImportDeclaration[source.value=/^next\\x2ffont\\x2f/]",
    message: fontMessage,
  },
  {
    selector:
      "ObjectExpression > Property:matches([key.name=fontFamily], [key.value=/^font(Family|-family)$/]):not([value.value=/^(inherit|var\\(--font-(sans|mono|serif)\\))$/])",
    message: fontMessage,
  },
  {
    selector: "AssignmentExpression[left.property.name=fontFamily]",
    message: fontMessage,
  },
];

/** @type {Awaited<import('typescript-eslint').Config>} */
export const themeTokenGuard = [
  {
    files: ["**/*.{jsx,tsx}"],
    languageOptions: { parser: tseslint.parser },
    rules: { "no-restricted-syntax": ["error", ...classes, ...declarations] },
  },
  {
    files: ["**/*.{js,ts,mjs,cjs,mts,cts}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...declarations,
        ...classSelectors(
          themeClassPatterns.filter(({ id }) => id === "font-family" || id === "token-override"),
        ),
      ],
    },
  },
  {
    files: ["**/*.{ts,mts,cts}"],
    languageOptions: { parser: tseslint.parser },
  },
  {
    files: ["**/*.css"],
    plugins: { css },
    language: "css/css",
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Declaration[property=/^${contract}$/]`, message: contractMessage },
        {
          selector:
            "Declaration[property=/^font(-family)?$/i]:not(:has(Function[name=var] Identifier[name=/^--font-(sans|mono|serif)$/])):not(:has(Identifier[name=inherit]))",
          message: fontMessage,
        },
      ],
    },
  },
];
