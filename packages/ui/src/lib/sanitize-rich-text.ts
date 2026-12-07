import DOMPurify from "isomorphic-dompurify";

/**
 * Reduces stored rich text to markup that is safe to put in the page. The API accepts any string,
 * so stored HTML is not limited to what the editor writes.
 */
export function sanitizeRichText(html: string) {
  // Quill opens links in a new tab, and DOMPurify drops `target` unless told otherwise.
  return DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
}
