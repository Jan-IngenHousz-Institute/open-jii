import type { Document, TopLevelBlock } from "@contentful/rich-text-types";

import { isAside, isEmptyParagraph, plainText, withoutMark } from "../reading/rich-text";

/** How a note starts in each language of the site. */
const NOTE = /^\s*(updated|aktualisiert|bijgewerkt)\b/i;

export interface ArticleTop {
  /** What changed since the post was written: "Updated December 2026: …". */
  note: TopLevelBlock | null;
  /** What the cover shows. */
  caption: TopLevelBlock | null;
  text: Document;
}

/**
 * The italic paragraphs before everything else are not part of the text. One that starts with
 * "Updated" is a note, any other one the caption of the cover. Without a cover it stays in the text.
 */
export function readArticleTop(document: Document, hasCover: boolean): ArticleTop {
  const top: ArticleTop = { note: null, caption: null, text: document };
  const blocks = document.content;
  let start = 0;

  for (; start < blocks.length; start++) {
    const block = blocks[start];
    if (isEmptyParagraph(block)) continue;
    const kind = NOTE.test(plainText(block)) ? "note" : "caption";
    if (!isAside(block) || top[kind] || (kind === "caption" && !hasCover)) break;
    top[kind] = withoutMark(block, "italic");
  }

  return { ...top, text: { ...document, content: blocks.slice(start) } };
}
