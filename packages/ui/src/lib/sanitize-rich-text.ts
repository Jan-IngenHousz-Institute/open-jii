import type { Nodes } from "hast";
import { fromHtml } from "hast-util-from-html";
import { sanitize } from "hast-util-sanitize";
import type { Schema } from "hast-util-sanitize";
import { toHtml } from "hast-util-to-html";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { ReactElement } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";

// DOMPurify's default URL rule: a known scheme or none, looking past the whitespace it strips first.
const SAFE_URL =
  /^(?:[\p{Cc}\p{Z}]*(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|(?![\p{Cc}\p{Z}]*[a-z][\p{Cc}\p{Z}a-z+.-]*:))/iu;

// The markup Quill writes for the editor's formats (see RichTextarea), plus older list and code markup.
const RICH_TEXT_SCHEMA: Schema = {
  tagNames: [
    "p",
    "br",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "strong",
    "em",
    "u",
    "code",
    "pre",
    "blockquote",
    "ol",
    "ul",
    "li",
    "a",
    "span",
    "div",
  ],
  attributes: {
    "*": [
      ["href", SAFE_URL],
      "target",
      "rel",
      // App utility classes would apply to stored markup too, so a class keeps only Quill's own names.
      ["className", /^ql-/],
      "dataList",
      "dataLanguage",
      "spellCheck",
    ],
  },
  // The href rule replaces the protocol list hast-util-sanitize would merge in from its defaults.
  protocols: {},
  // Removed with their content instead of unwrapped, as DOMPurify does by default.
  strip: [
    "annotation-xml",
    "audio",
    "colgroup",
    "desc",
    "foreignobject",
    "head",
    "iframe",
    "math",
    "mi",
    "mn",
    "mo",
    "ms",
    "mtext",
    "noembed",
    "noframes",
    "noscript",
    "plaintext",
    "script",
    "selectedcontent",
    "style",
    "svg",
    "template",
    "thead",
    "title",
    "video",
    "xmp",
  ],
};

// The class rule can leave an element with no classes, which would still render as class="".
function dropEmptyClassNames(node: Nodes) {
  if (node.type === "element") {
    const { className } = node.properties;
    if (Array.isArray(className) && className.length === 0) {
      delete node.properties.className;
    }
  }

  if ("children" in node) {
    for (const child of node.children) dropEmptyClassNames(child);
  }
}

function sanitizeRichTextTree(html: string) {
  const tree = sanitize(fromHtml(html, { fragment: true }), RICH_TEXT_SCHEMA);
  dropEmptyClassNames(tree);
  return tree;
}

/**
 * Reduces stored rich text to the markup the editor writes. The API accepts any string, so stored
 * HTML is not limited to the editor's output.
 */
export function sanitizeRichText(html: string) {
  return toHtml(sanitizeRichTextTree(html));
}

export function sanitizeRichTextToReact(html: string): ReactElement {
  return toJsxRuntime(sanitizeRichTextTree(html), { Fragment, jsx, jsxs });
}
