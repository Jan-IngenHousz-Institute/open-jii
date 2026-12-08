import DOMPurify from "isomorphic-dompurify";
import type { Config, UponSanitizeAttributeHook } from "isomorphic-dompurify";

// The markup Quill writes for the editor's formats (see RichTextarea), plus older list and code markup.
const RICH_TEXT_CONFIG = {
  ALLOWED_TAGS: [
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
  ALLOWED_ATTR: ["href", "target", "rel", "class", "data-list", "data-language", "spellcheck"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
} satisfies Config;

// App utility classes would apply to stored markup too, so a class keeps only Quill's own names.
const keepQuillClasses: UponSanitizeAttributeHook = (_node, event) => {
  if (event.attrName !== "class") return;

  const quillClasses = event.attrValue.split(/\s+/).filter((name) => name.startsWith("ql-"));
  event.attrValue = quillClasses.join(" ");
  event.keepAttr = quillClasses.length > 0;
};

/**
 * Reduces stored rich text to the markup the editor writes. The API accepts any string, so stored
 * HTML is not limited to the editor's output.
 */
export function sanitizeRichText(html: string) {
  // DOMPurify is a shared instance, so the class hook is only registered for this call.
  DOMPurify.addHook("uponSanitizeAttribute", keepQuillClasses);
  try {
    return DOMPurify.sanitize(html, RICH_TEXT_CONFIG);
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", keepQuillClasses);
  }
}
