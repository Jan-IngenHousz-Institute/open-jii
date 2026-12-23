import { INLINES } from "@contentful/rich-text-types";
import type { Block, Document, Inline, Text } from "@contentful/rich-text-types";

import { plotFacts } from "./plot-facts";

const PLACEHOLDER = /\{([^{}]*)\}/g;

interface Edit {
  start: number;
  end: number;
  text: string;
}

function isFact(name: string, facts: Record<string, string>) {
  return Object.hasOwn(facts, name);
}

function placeholderProblems(text: string, facts: Record<string, string>) {
  const unknown = [...text.matchAll(PLACEHOLDER)]
    .map(([whole, name]) => ({ whole, name }))
    .filter(({ name }) => !isFact(name, facts))
    .map(({ whole }) => whole);
  // A brace without its partner is a placeholder somebody mistyped.
  const strayBrace = /[{}]/.test(text.replaceAll(PLACEHOLDER, ""));
  return strayBrace ? [...unknown, text.trim()] : unknown;
}

function sentences(text: string, locale: string) {
  // Firefox before 125 cannot split sentences. The whole paragraph then goes with a bad placeholder.
  if (!("Segmenter" in Intl)) return [{ start: 0, end: text.length }];
  // A capital stands in for each placeholder, so that one opening a sentence reads as its start.
  const readable = text.replaceAll(PLACEHOLDER, (whole) => "X".repeat(whole.length));
  return [...new Intl.Segmenter(locale, { granularity: "sentence" }).segment(readable)].map(
    ({ index, segment }) => ({ start: index, end: index + segment.length }),
  );
}

/**
 * Fills a text that may be split over several runs, as rich text is where the formatting changes. A
 * value lands in the run where its placeholder starts. A sentence with a placeholder that cannot be
 * filled is left out whole.
 */
function fillRuns(runs: string[], locale: string) {
  const text = runs.join("");
  if (!/[{}]/.test(text)) return runs;

  const facts: Record<string, string> = plotFacts(locale);
  const edits = sentences(text, locale).flatMap(({ start, end }): Edit[] => {
    const sentence = text.slice(start, end);
    if (placeholderProblems(sentence, facts).length > 0) return [{ start, end, text: "" }];
    return [...sentence.matchAll(PLACEHOLDER)].map((match) => ({
      start: start + match.index,
      end: start + match.index + match[0].length,
      text: facts[match[1]],
    }));
  });

  let runStart = 0;
  return runs.map((run) => {
    const runEnd = runStart + run.length;
    let filled = "";
    let position = runStart;
    for (const edit of edits) {
      if (edit.end <= runStart || edit.start >= runEnd) continue;
      filled += text.slice(position, Math.max(position, edit.start));
      if (edit.start >= runStart) filled += edit.text;
      position = Math.min(edit.end, runEnd);
    }
    filled += text.slice(position, runEnd);
    runStart = runEnd;
    return filled;
  });
}

/** Fills placeholders such as `{flashYield}` in a plain text field. */
export function fillPlaceholders(text: string | null | undefined, locale: string) {
  return fillRuns([text ?? ""], locale)[0].trim();
}

type RichTextNode = Block | Inline | Text;

const isText = (node: RichTextNode): node is Text => node.nodeType === "text";

/** A paragraph or heading: its children are text and links, never other blocks. */
function holdsText(node: Block | Inline) {
  return node.content.length > 0 && node.content.every((child) => isText(child) || isLink(child));
}

function isLink(node: RichTextNode) {
  return node.nodeType === INLINES.HYPERLINK;
}

function textRuns(node: RichTextNode): string[] {
  return isText(node) ? [node.value] : node.content.flatMap(textRuns);
}

function withRuns(node: RichTextNode, runs: string[]): RichTextNode {
  if (isText(node)) return { ...node, value: runs.shift() ?? "" };
  const content = node.content
    .map((child) => withRuns(child, runs))
    .filter((child) => !isLink(child) || textRuns(child).some(Boolean));
  return { ...node, content } as Block | Inline;
}

function fillNode(node: RichTextNode, locale: string): RichTextNode | null {
  if (isText(node)) return node;
  if (holdsText(node)) {
    const runs = textRuns(node);
    const filled = fillRuns(runs, locale);
    // An empty paragraph an editor left is theirs to keep; one emptied here would leave a gap.
    if (runs.some((run) => run.trim()) && !filled.some((run) => run.trim())) return null;
    return withRuns(node, filled);
  }
  const content = node.content
    .map((child) => fillNode(child, locale))
    .filter((child) => child !== null);
  if (node.content.length > 0 && content.length === 0) return null;
  return { ...node, content } as Block | Inline;
}

/** The lines of a long text field, without those that are empty. */
export function fillLines(text: string | null | undefined, locale: string) {
  return fillPlaceholders(text, locale).split(/\n+/).filter(Boolean);
}

/** The same for a rich text field, read paragraph by paragraph. */
export function fillRichText(document: Document, locale: string): Document {
  return {
    ...document,
    content: document.content
      .map((node) => fillNode(node, locale))
      .filter((node) => node !== null) as Document["content"],
  };
}

/** Placeholders that would cost a text its sentence, for checks that must fail before it is shown. */
export function unknownPlaceholders(text: string | Document) {
  const facts: Record<string, string> = plotFacts("en-US");
  const paragraphs = (node: Document | RichTextNode): string[] => {
    if (node.nodeType === "text") return [node.value];
    const block = node as Block;
    return holdsText(block) ? [textRuns(block).join("")] : block.content.flatMap(paragraphs);
  };
  const texts = typeof text === "string" ? [text] : paragraphs(text);
  return texts.flatMap((paragraph) => placeholderProblems(paragraph, facts));
}
