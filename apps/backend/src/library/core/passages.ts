import { createHash } from "node:crypto";

import type { LibrarySection, Passage } from "./models/library.model";

/** Raise this when the splitting below changes, so the next sync splits every document again. */
const PASSAGE_RULES = 1;

const MAX_LENGTH = 1000;

function pack(pieces: string[], separator: string): string[] {
  const packed: string[] = [];
  for (const piece of pieces) {
    const last = packed.at(-1);
    if (last !== undefined && last.length + separator.length + piece.length <= MAX_LENGTH) {
      packed[packed.length - 1] = last + separator + piece;
    } else {
      packed.push(piece);
    }
  }
  return packed;
}

/** The words of a sentence. "Table 1 (table not included)" stays one piece, and no piece is too long. */
function splitWords(sentence: string): string[] {
  const words: string[] = sentence.match(/(?:\S+ )?\S+ \(\w+ not included\)\S*|\S+/g) ?? [];
  return words.flatMap((word) =>
    word.length <= MAX_LENGTH ? [word] : (word.match(/.{1,500}/gsu) ?? []),
  );
}

function splitParagraph(paragraph: string): string[] {
  if (paragraph.length <= MAX_LENGTH) return [paragraph];
  const sentences = paragraph
    .split(/(?<=[.!?])(?<!\b(?:Fig|Tab)s?\.)\s+(?=[\p{Lu}\p{N}(])/u)
    .flatMap((sentence) =>
      sentence.length <= MAX_LENGTH ? [sentence] : pack(splitWords(sentence), " "),
    );
  return pack(sentences, " ");
}

/** Splits each section on its own, so a passage always links to the heading it stands under. */
export function toPassages(sections: LibrarySection[], url: string): Passage[] {
  return sections.flatMap(({ heading, anchor, text }) =>
    pack(
      text
        .split("\n")
        .filter((line) => line.trim())
        .flatMap(splitParagraph),
      "\n",
    ).map((passage) => ({
      heading,
      link: anchor === null ? url : `${url}#${encodeURIComponent(anchor)}`,
      text: passage,
    })),
  );
}

/** Tells whether a stored document is still what its source and the rules above make of it. */
export function versionOf(content: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify([PASSAGE_RULES, content]))
    .digest("hex");
}
