import type { Document } from "@contentful/rich-text-types";

const textOf = (node: object): string => {
  if ("value" in node) return String(node.value);
  return "content" in node ? (node.content as object[]).map(textOf).join("") : "";
};

/** The first sentence of the first paragraph that has any words. */
export function firstSentence(document: Document) {
  const text = document.content.map((node) => textOf(node).trim()).find(Boolean) ?? "";
  // Ends at a stop with a new sentence after it, so not at that of an address or a version.
  return /^[^]+?[.!?](?=\s+[\p{Lu}\d]|\s*$|\s+openJII)/u.exec(text)?.[0] ?? text;
}
