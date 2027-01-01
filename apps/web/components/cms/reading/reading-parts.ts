import type { Block, Inline, Text, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS, INLINES } from "@contentful/rich-text-types";

import type { RichImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { isVideoAsset } from "../contentful/ctf-video";
import {
  exactText,
  isAside,
  isBold,
  isCode,
  isCodeName,
  isText,
  joinCode,
  plainText,
  withoutMark,
} from "./rich-text";
import type { RichNode } from "./rich-text";

export interface CodeSample {
  name: string | null;
  code: string;
  /** What to know about it, from the italic paragraph below. */
  hint: TopLevelBlock | null;
}

export interface ReadingLink {
  uri: string;
  title: string;
  description: string;
}

export interface AssistantQuestion {
  question: Block[];
  /** What an assistant needs to know as well, from the italic paragraph below the question. */
  context: string | null;
  /** What the reader pastes into an assistant. */
  copied: string;
  calls: { name: string; result: string }[];
  answer: TopLevelBlock[];
  links: ReadingLink[];
}

export interface ReadingMedia {
  entry: RichImageFieldsFragment;
  /** The same picture for the dark page. */
  dark: RichImageFieldsFragment | null;
}

export type ReadingPart =
  | { kind: "text"; blocks: TopLevelBlock[] }
  | { kind: "code"; samples: CodeSample[] }
  | { kind: "question"; question: AssistantQuestion }
  | { kind: "links"; links: ReadingLink[] }
  /** One video, one picture, or the pictures that stand together. */
  | { kind: "media"; media: ReadingMedia[]; caption: TopLevelBlock | null };

const isBlank = (node: Block | Inline | Text) => plainText(node).trim() === "";

/** A paragraph that is one link, with an optional description on the line below it. */
export function readLink(block: RichNode): ReadingLink | null {
  if (block.nodeType !== BLOCKS.PARAGRAPH || isText(block)) return null;
  const nodes = block.content as RichNode[];
  const at = nodes.findIndex((node) => !isBlank(node));
  const link = nodes.at(at);
  if (at === -1 || link?.nodeType !== INLINES.HYPERLINK || isText(link)) return null;
  const rest = nodes.slice(at + 1);
  const below = rest.map(plainText).join("");
  const isOneLink = rest.every(isText) && (below.trim() === "" || /^\s*\n/.test(below));
  const { uri } = link.data as { uri?: string };
  if (!isOneLink || !uri) return null;
  // The line break can also be inside the link, where the whole text is linked.
  const [title, ...lines] = plainText(link).trim().split("\n");
  return { uri, title: title.trim(), description: [...lines, below.trim()].join("\n").trim() };
}

function readCalls(block: RichNode) {
  return exactText(plainText(block))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [, name = line, result = ""] = /^\s*(\S+)\s*(.*)$/.exec(line) ?? [];
      return { name, result };
    });
}

/** A quote that starts bold is a question to an assistant. All other quotes stay quotes. */
function readQuestion(quote: TopLevelBlock): AssistantQuestion | null {
  if (quote.nodeType !== BLOCKS.QUOTE) return null;
  const lines = (quote.content as Block[]).filter((line) => !isBlank(line));
  const end = lines.findIndex((line) => !isBold(line));
  const question = lines.slice(0, end === -1 ? undefined : end);
  if (question.length === 0) return null;

  const rest = lines.slice(question.length);
  const context = rest.length > 0 && isAside(rest[0]) ? plainText(rest[0]).trim() : null;
  const below = context === null ? rest : rest.slice(1);
  const links = below.map(readLink);
  return {
    question: question.map((line) => withoutMark(line, "bold")),
    context,
    copied: [...question.map(plainText), context ?? ""]
      .map((text) => exactText(text).trim())
      .filter(Boolean)
      .join("\n\n"),
    calls: below.filter(isCode).flatMap(readCalls),
    answer: below.filter((line, index) => !isCode(line) && !links[index]) as TopLevelBlock[],
    links: links.filter((link) => link !== null),
  };
}

const isVideo = ({ image }: RichImageFieldsFragment) => isVideoAsset(image?.contentType);

/** "Data tab (light)" and "Data tab (dark)", as the titles of two pictures, are one picture. */
function isDarkOf(light: RichImageFieldsFragment, dark: RichImageFieldsFragment) {
  const name = /^(.*)\(light\)\s*$/i.exec(light.image?.title ?? "")?.[1].trim();
  const other = /^(.*)\(dark\)\s*$/i.exec(dark.image?.title ?? "")?.[1].trim();
  return name !== undefined && name === other;
}

/**
 * Sorts a text into what the page draws. Contentful has no blocks for code, questions or link rows,
 * so editors write them after the rules in `apps/docs/content/developers/extending/blog-posts.mdx`.
 */
export function readParts(
  document: TopLevelBlock[],
  mediaOf: (block: TopLevelBlock) => RichImageFieldsFragment | null,
): ReadingPart[] {
  const blocks = joinCode(document);
  const parts: ReadingPart[] = [];
  let index = 0;

  const takeCode = (): CodeSample => {
    const name = isCodeName(blocks, index) ? plainText(blocks[index++]).trim() : null;
    const code = exactText(plainText(blocks[index++]));
    const isHint = index < blocks.length && isAside(blocks[index]);
    return { name, code, hint: isHint ? withoutMark(blocks[index++], "italic") : null };
  };

  const nextMedia = () => (index < blocks.length ? mediaOf(blocks[index]) : null);
  const takeMedia = (entry: RichImageFieldsFragment): ReadingMedia => {
    index++;
    const next = nextMedia();
    const dark = next && isDarkOf(entry, next) ? next : null;
    if (dark) index++;
    return { entry, dark };
  };

  while (index < blocks.length) {
    const block = blocks[index];
    const link = readLink(block);
    const question = readQuestion(block);
    const first = mediaOf(block);

    if (isCodeName(blocks, index)) {
      const samples: CodeSample[] = [];
      while (isCodeName(blocks, index)) samples.push(takeCode());
      parts.push({ kind: "code", samples });
    } else if (isCode(block)) {
      parts.push({ kind: "code", samples: [takeCode()] });
    } else if (question) {
      index++;
      if (index < blocks.length && blocks[index].nodeType === BLOCKS.TABLE) {
        question.answer.push(blocks[index++]);
      }
      parts.push({ kind: "question", question });
    } else if (link) {
      const links: ReadingLink[] = [];
      for (let next: ReadingLink | null = link; next; ) {
        links.push(next);
        index++;
        next = index < blocks.length ? readLink(blocks[index]) : null;
      }
      parts.push({ kind: "links", links });
    } else if (first) {
      const media = [takeMedia(first)];
      for (let next = nextMedia(); next && !isVideo(first) && !isVideo(next); next = nextMedia()) {
        media.push(takeMedia(next));
      }
      const hasCaption = index < blocks.length && isAside(blocks[index]);
      const caption = hasCaption ? withoutMark(blocks[index++], "italic") : null;
      parts.push({ kind: "media", media, caption });
    } else {
      const last = parts.at(-1);
      if (last?.kind === "text") last.blocks.push(block);
      else parts.push({ kind: "text", blocks: [block] });
      index++;
    }
  }
  return parts;
}
