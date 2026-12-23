import type { Block, Inline, Text, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS } from "@contentful/rich-text-types";

export type RichNode = Block | Inline | Text;
export type Mark = "bold" | "italic" | "code";

export const isText = (node: RichNode): node is Text => node.nodeType === "text";

const textsOf = (node: RichNode): Text[] =>
  isText(node) ? [node] : (node.content as RichNode[]).flatMap(textsOf);

export const plainText = (node: RichNode) =>
  textsOf(node)
    .map(({ value }) => value)
    .join("");

/** Whether every word of it has the mark. A space without the mark does not count. */
export function isMarked(node: RichNode, mark: Mark) {
  const words = textsOf(node).filter(({ value }) => value.trim() !== "");
  return words.length > 0 && words.every(({ marks }) => marks.some(({ type }) => type === mark));
}

const isParagraph = (node: RichNode) => node.nodeType === BLOCKS.PARAGRAPH;

export const isEmptyParagraph = (node: RichNode) =>
  isParagraph(node) && plainText(node).trim() === "";
export const isCode = (node: RichNode) => isParagraph(node) && isMarked(node, "code");
export const isBold = (node: RichNode) => isParagraph(node) && isMarked(node, "bold");
/** An italic line belongs to what stands above it. Code in italics is still code. */
export const isAside = (node: RichNode) =>
  isParagraph(node) && isMarked(node, "italic") && !isMarked(node, "code");

/** The same text without the mark, once the mark has said what the paragraph is for. */
export function withoutMark<T extends RichNode>(node: T, mark: Mark): T {
  if (isText(node)) return { ...node, marks: node.marks.filter(({ type }) => type !== mark) };
  const content = (node.content as RichNode[]).map((child) => withoutMark(child, mark));
  return { ...node, content };
}

/**
 * Text that a reader pastes somewhere else. Word processors and phones replace straight quotes and
 * spaces with others that a terminal or an assistant does not take for the same.
 */
export const exactText = (value: string) =>
  value
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2018\u2019\u201a]/g, "'")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");

/**
 * Pasted code arrives as one paragraph for each line. Code paragraphs in a row become one, and an
 * empty paragraph between two of them an empty line.
 */
export function joinCode<T extends RichNode>(blocks: T[]): T[] {
  const joined: T[] = [];
  let emptyLines: T[] = [];
  for (const block of blocks) {
    const last = joined.at(-1);
    if (isEmptyParagraph(block)) {
      emptyLines.push(block);
    } else if (last && isCode(last) && isCode(block)) {
      const value = [plainText(last), ...emptyLines.map(() => ""), plainText(block)].join("\n");
      const text: Text = { nodeType: "text", value, marks: [{ type: "code" }], data: {} };
      joined[joined.length - 1] = { ...last, content: [text] };
      emptyLines = [];
    } else {
      joined.push(...emptyLines, block);
      emptyLines = [];
    }
  }
  return [...joined, ...emptyLines];
}

/** The small heading right above a code block is the name of that block, not a part of the text. */
export const isCodeName = (blocks: readonly TopLevelBlock[], index: number) =>
  blocks[index]?.nodeType === BLOCKS.HEADING_6 &&
  index + 1 < blocks.length &&
  isCode(blocks[index + 1]);
