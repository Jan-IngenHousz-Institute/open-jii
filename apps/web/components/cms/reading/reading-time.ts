import type { Document } from "@contentful/rich-text-types";

import { plainText } from "./rich-text";

const WORDS_PER_MINUTE = 220;

/** How long a text takes to read, in whole minutes. */
export function readingMinutes(document: Document) {
  // Block by block, so that the last word of one and the first of the next stay two words.
  const words = document.content.flatMap((block) => plainText(block).match(/\S+/g) ?? []).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
