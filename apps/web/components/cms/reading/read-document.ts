import type { Document, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS } from "@contentful/rich-text-types";

import { isBold, isCodeName, joinCode, plainText } from "./rich-text";

export interface ReadingSection {
  id: string;
  title: string;
}

const HEADINGS: string[] = [
  BLOCKS.HEADING_1,
  BLOCKS.HEADING_2,
  BLOCKS.HEADING_3,
  BLOCKS.HEADING_4,
  BLOCKS.HEADING_5,
  BLOCKS.HEADING_6,
];
const READING_HEADINGS = [BLOCKS.HEADING_2, BLOCKS.HEADING_3, BLOCKS.HEADING_4];

const isNumbered = (block: TopLevelBlock) => isBold(block) && /^\s*\d+\.\s/.test(plainText(block));

/**
 * Finds the heading level of each block. Editors pick heading 4 or 6 for its size, so the levels a
 * text uses are counted from the first one down. A text without headings that numbers its bold
 * lines, as the terms do, means those as headings.
 */
function headingDepths(blocks: TopLevelBlock[]): (number | null)[] {
  // A name of a code block looks like a heading in the editor and is none.
  const types = blocks.map(({ nodeType }, index) => (isCodeName(blocks, index) ? null : nodeType));
  const present = new Set<string | null>(types);
  const used = HEADINGS.filter((type) => present.has(type));
  if (used.length > 0) {
    return types.map((type) => {
      const depth = type ? used.indexOf(type) : -1;
      return depth === -1 ? null : depth;
    });
  }

  const firstNumbered = blocks.findIndex(isNumbered);
  if (firstNumbered === -1 || blocks.filter(isNumbered).length < 3) return blocks.map(() => null);
  return blocks.map((block, index) => {
    if (index < firstNumbered || !isBold(block)) return null;
    return isNumbered(block) ? 0 : 1;
  });
}

function sectionId(title: string, taken: Set<string>) {
  const words = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  const base = words || "section";
  let id = base;
  for (let count = 2; taken.has(id); count++) id = `${base}-${count}`;
  taken.add(id);
  return id;
}

/**
 * Prepares Contentful rich text for reading: headings in order, each with an address, and without
 * the empty lines editors use as spacing. `sections` are the headings of the first level.
 * The page's `h1` is its title, so a text starts at the second level unless it sits deeper.
 */
export function readDocument(
  document: Document,
  firstHeading: 2 | 3 = 2,
): { document: Document; sections: ReadingSection[] } {
  const levels = READING_HEADINGS.slice(firstHeading - 2);
  const blocks = joinCode(document.content).filter(
    (block) =>
      !(block.nodeType === BLOCKS.PARAGRAPH || HEADINGS.includes(block.nodeType)) ||
      plainText(block).trim() !== "",
  );
  const depths = headingDepths(blocks);
  const taken = new Set<string>();
  const sections: ReadingSection[] = [];

  const content = blocks.map((block, index) => {
    const depth = depths[index];
    if (depth === null) return block;
    const title = plainText(block).trim();
    const id = sectionId(title, taken);
    if (depth === 0) sections.push({ id, title });
    return {
      ...block,
      nodeType: levels[Math.min(depth, levels.length - 1)],
      data: { id },
    } as TopLevelBlock;
  });

  return { document: { ...document, content }, sections };
}
