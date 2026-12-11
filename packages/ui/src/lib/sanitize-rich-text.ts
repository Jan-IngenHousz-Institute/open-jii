import type { Nodes } from "hast";
import { fromParse5 } from "hast-util-from-parse5";
import { sanitize } from "hast-util-sanitize";
import type { Schema } from "hast-util-sanitize";
import { toHtml } from "hast-util-to-html";
import { html, parseFragment } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

type ParsedParent = DefaultTreeAdapterMap["parentNode"];
type ParsedChild = DefaultTreeAdapterMap["childNode"];

// Quill nests a few levels. The passes after parsing recurse, so far deeper markup overflows the stack.
const MAX_DEPTH = 100;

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

function isKept(child: ParsedChild, depth: number) {
  if (!("namespaceURI" in child)) return true;

  // SVG and MathML are removed anyway, and a template inside them breaks the conversion.
  return child.namespaceURI === html.NS.HTML && child.nodeName !== "template" && depth < MAX_DEPTH;
}

// Drops foreign markup and anything nested past MAX_DEPTH, without recursing.
function pruneParsed(root: ParsedParent) {
  const pending: [ParsedParent, number][] = [[root, 0]];

  for (let next = pending.pop(); next; next = pending.pop()) {
    const [parent, depth] = next;
    parent.childNodes = parent.childNodes.filter((child) => isKept(child, depth));

    for (const child of parent.childNodes) {
      if ("childNodes" in child) pending.push([child, depth + 1]);
    }
  }
}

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

/**
 * Reduces stored rich text to the markup the editor writes. The API accepts any string, so stored
 * HTML is not limited to the editor's output.
 */
export function sanitizeRichText(source: string) {
  // Scripting off, as DOMPurify's DOMParser parses, so a noscript's content goes with it.
  const parsed = parseFragment(source, { scriptingEnabled: false });
  pruneParsed(parsed);

  const tree = sanitize(fromParse5(parsed), RICH_TEXT_SCHEMA);
  dropEmptyClassNames(tree);

  return toHtml(tree);
}
