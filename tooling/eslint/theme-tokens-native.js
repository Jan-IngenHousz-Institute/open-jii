import { readFileSync } from "node:fs";

import { themeClassPatterns } from "./theme-tokens.js";

/**
 * The platform's token guard for React Native. It adds what only exists there:
 * colours passed as props or style values, fonts named in a style, and the bare
 * `Text` and `TextInput`, which fall back to the system font.
 *
 * `font-*` classes name one static face each, so no weight is ever set.
 */

const FONT_CLASSES = "sans|normal|medium|semibold|bold|mono";

// Every colour in theme.css becomes a Tailwind name through its `--color-*` line.
const theme = readFileSync(new URL("../../packages/theme/src/theme.css", import.meta.url), "utf8");
const THEME_COLORS = Array.from(theme.matchAll(/--color-([\w-]+):/g), ([, name]) => name).join("|");

/** What else can follow `text-`, `border-` or `bg-`: a size, an alignment, a line style or a side. */
const NOT_A_COLOR =
  "transparent|xs|sm|base|lg|xl|left|center|right|justify|start|end|solid|dashed|dotted|none|[trblsexy]";

/** `border-destructive`, `border-b-border`, `text-sm`, `border-l-4` or `text-[13px]`. */
const KNOWN = `(?:[trblsexy]{1,2}-)?(?:(?:${THEME_COLORS}|${NOT_A_COLOR})(?![\\w-])|[\\d[])`;

const nativeClassPatterns = [
  {
    // The second lookahead lets CSS for a WebView through, such as `text-decoration: none`.
    source: `(?:^|[\\s:!])(?:bg|text|border|from|via|to|fill|stroke)-(?!${KNOWN})(?![\\w-]+\\s*:)[a-zA-Z]`,
    message:
      "This colour name is not in theme.css. Use the platform's token: status-active for success, status-stale for a warning, destructive for an error, status-published for information.",
  },
  {
    source: `(?:^|[\\s:!])font-(?!(?:${FONT_CLASSES})(?![\\w-])|[\\w-]+:)[\\w[-]`,
    message:
      "No font file is loaded for this class. Use font-sans, font-medium, font-semibold, font-bold or font-mono.",
  },
  {
    source:
      "(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\\w-])|(?:rgba?|hsla?|oklch)\\()",
    message:
      "Literal colour. Use a theme class, or useThemeColors() where a component needs a value.",
  },
];

const stringRules = [...themeClassPatterns, ...nativeClassPatterns].flatMap(
  ({ source, message }) => [
    { selector: `Literal[value=/${source}/]`, message },
    { selector: `TemplateElement[value.cooked=/${source}/]`, message },
  ],
);

/** @type {Awaited<import('typescript-eslint').Config>} */
export const nativeThemeTokenGuard = [
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/shared/theme/*.generated.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...stringRules,
        {
          selector: "Property[key.name='fontFamily']:not([value.object.name='themeFonts'])",
          message: "Use a font-* class, or themeFonts where only a style value works.",
        },
        {
          selector: "Property[key.name='fontWeight']",
          message:
            "Android draws a fake bold on top of the font file. Use a font-* class, or themeFonts where only a style value works.",
        },
        {
          selector:
            "ImportDeclaration[source.value='react-native'] > ImportSpecifier[imported.name=/^Text(Input)?$/]",
          message:
            "Import Text and TextInput from ~/shared/ui/text, which carries the platform font.",
        },
      ],
    },
  },
  {
    files: ["src/shared/ui/text.tsx"],
    rules: { "no-restricted-syntax": "off" },
  },
];
