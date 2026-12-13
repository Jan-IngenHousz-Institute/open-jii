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

const patterns = [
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
].map(({ source, message }) => ({ regex: new RegExp(source), message }));

export default {
  meta: { name: "theme" },
  rules: {
    tokens: {
      create(context) {
        function check(node, value) {
          if (typeof value !== "string") return;
          for (const { regex, message } of patterns) {
            if (regex.test(value)) context.report({ node, message });
          }
        }
        return {
          Literal(node) {
            check(node, node.value);
          },
          TemplateElement(node) {
            check(node, node.value.cooked);
          },
        };
      },
    },
  },
};
