"use client";

import { publicNavigationHref } from "@/components/navigation/public-navigation-links";
import { documentToReactComponents } from "@contentful/rich-text-react-renderer";
import type { Options } from "@contentful/rich-text-react-renderer";
import type { Document, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS, INLINES, MARKS } from "@contentful/rich-text-types";
import Link from "next/link";
import { Fragment, useMemo } from "react";
import type { ReactNode } from "react";

import type { RichImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { CodeSamples } from "./code-samples";
import { LinkRows } from "./link-rows";
import { QuestionToAssistant } from "./question-to-assistant";
import { readDocument } from "./read-document";
import { MediaGroup } from "./reading-media";
import { readParts } from "./reading-parts";
import type { ReadingLink } from "./reading-parts";
import { ReadingTable } from "./reading-table";
import { isCode } from "./rich-text";
import type { RichNode } from "./rich-text";

/** The `links` of a rich text field, which hold what its embedded blocks point at. */
export interface ReadingLinks {
  entries: { block: (RichImageFieldsFragment | null)[] };
}

interface ReadingTextProps {
  document: Document;
  links?: ReadingLinks | null;
  locale: string;
  /** The level of the text's own headings. */
  firstHeading?: 2 | 3;
  /** A blog post: its first paragraph is larger, and so are its headings. */
  isArticle?: boolean;
}

interface Renderer {
  locale: string;
  links: ReadingLinks | null | undefined;
  tableLabel: string;
  isArticle: boolean;
}

const headingId = (node: { data: unknown }) => (node.data as { id?: string }).id;

/** A page, an address to write to or call, or a part of the same page. Null for anything else. */
function linkHref(uri: string | undefined, locale: string) {
  const address = uri?.trim();
  if (!address) return null;
  return /^(mailto:|tel:|#)/i.test(address) ? address : publicNavigationHref(address, locale);
}

const mediaIn = (links: ReadingLinks | null | undefined) => (block: TopLevelBlock) => {
  if (block.nodeType !== BLOCKS.EMBEDDED_ENTRY) return null;
  const { target } = block.data as { target?: { sys?: { id?: string } } };
  const entry = links?.entries.block.find((item) => item?.sys.id === target?.sys?.id);
  return entry?.image ? entry : null;
};

const renderOptions = (renderer: Renderer): Options => ({
  renderText: (text) =>
    // An editor's line break inside a paragraph is one on the page.
    text.split("\n").flatMap((line, index) => (index === 0 ? [line] : [<br key={index} />, line])),
  renderMark: {
    [MARKS.BOLD]: (text) => <strong className="font-semibold">{text}</strong>,
    [MARKS.ITALIC]: (text) => <em>{text}</em>,
    // An underline would pass for a link.
    [MARKS.UNDERLINE]: (text) => text,
    [MARKS.CODE]: (text) => (
      <code className="bg-muted rounded-[5px] px-[0.38em] py-[0.12em] font-mono text-[0.88em] font-medium">
        {text}
      </code>
    ),
  },
  renderNode: {
    [BLOCKS.HEADING_2]: (node, children) => (
      <h2
        id={headingId(node)}
        className={
          renderer.isArticle
            ? "mt-[clamp(44px,6vw,84px)] max-w-[18em] scroll-mt-6 text-[clamp(1.8rem,1.35rem+1.7vw,2.65rem)] leading-[1.08] tracking-[-0.028em] first:mt-0 [&_em]:not-italic"
            : "mt-[1.4em] max-w-[24em] scroll-mt-8 text-[clamp(1.75rem,1.5rem+1vw,2.25rem)] leading-[1.1] first:mt-0 [&_em]:not-italic"
        }
      >
        {children}
      </h2>
    ),
    [BLOCKS.HEADING_3]: (node, children) => (
      <h3 id={headingId(node)} className="mt-[1.1em] max-w-[36em] scroll-mt-8 first:mt-0">
        {children}
      </h3>
    ),
    [BLOCKS.HEADING_4]: (node, children) => (
      <h4
        id={headingId(node)}
        className="mt-[0.8em] max-w-[48em] scroll-mt-8 text-[1.25rem] font-semibold leading-tight first:mt-0"
      >
        {children}
      </h4>
    ),
    [BLOCKS.PARAGRAPH]: (_node, children) => <p>{children}</p>,
    [BLOCKS.UL_LIST]: (_node, children) => (
      <ul className="marker:text-primary grid max-w-[40rem] list-disc gap-2 pl-6">{children}</ul>
    ),
    [BLOCKS.OL_LIST]: (_node, children) => (
      <ol className="marker:text-primary grid max-w-[52rem] list-decimal gap-4 pl-8 marker:font-semibold marker:tabular-nums">
        {children}
      </ol>
    ),
    [BLOCKS.LIST_ITEM]: (node, children) => (
      <li className="pl-1 [&>:is(ul,ol)]:mt-2">
        {(node.content as RichNode[]).some(isCode) ? (
          // A step with its command.
          <div className="grid gap-3.5 [&>*]:min-w-0">
            <Parts blocks={node.content as TopLevelBlock[]} renderer={renderer} />
          </div>
        ) : (
          children
        )}
      </li>
    ),
    [BLOCKS.QUOTE]: (_node, children) => (
      <blockquote className="my-3 grid max-w-[46rem] gap-3 text-[clamp(1.3rem,1.15rem+0.6vw,1.6rem)] leading-[1.42] tracking-[-0.012em]">
        {children}
      </blockquote>
    ),
    [BLOCKS.HR]: () => <hr className="border-border my-6 max-w-[40rem]" />,
    [BLOCKS.TABLE]: (node) => (
      <ReadingTable
        table={node}
        label={renderer.tableLabel}
        renderBlocks={(blocks) => renderText(blocks, renderer)}
      />
    ),
    [BLOCKS.EMBEDDED_ENTRY]: () => null,
    [INLINES.HYPERLINK]: (node, children) => {
      const href = linkHref((node.data as { uri?: string }).uri, renderer.locale);
      return href ? <Link href={href}>{children}</Link> : children;
    },
    [INLINES.ENTRY_HYPERLINK]: (_node, children) => children,
    [INLINES.ASSET_HYPERLINK]: (_node, children) => children,
  },
});

function renderText(blocks: TopLevelBlock[], renderer: Renderer): ReactNode {
  const document: Document = { nodeType: BLOCKS.DOCUMENT, data: {}, content: blocks };
  return documentToReactComponents(document, renderOptions(renderer));
}

/** The parts of a text one after the other, for a grid around them. */
function Parts({ blocks, renderer }: { blocks: TopLevelBlock[]; renderer: Renderer }) {
  const renderBlocks = (inside: TopLevelBlock[]) => renderText(inside, renderer);
  const withHref = (links: ReadingLink[]) =>
    links.map((link) => ({ ...link, href: linkHref(link.uri, renderer.locale) }));

  return readParts(blocks, mediaIn(renderer.links)).map((part, index) => {
    switch (part.kind) {
      case "text":
        return <Fragment key={index}>{renderBlocks(part.blocks)}</Fragment>;
      case "code":
        return <CodeSamples key={index} samples={part.samples} renderBlocks={renderBlocks} />;
      case "question":
        return (
          <QuestionToAssistant
            key={index}
            question={part.question}
            links={withHref(part.question.links)}
            renderBlocks={renderBlocks}
          />
        );
      case "links":
        return <LinkRows key={index} links={withHref(part.links)} />;
      case "media":
        return (
          <MediaGroup
            key={index}
            media={part.media}
            caption={part.caption}
            renderBlocks={renderBlocks}
          />
        );
    }
  });
}

interface ReadingCaptionProps {
  paragraph: TopLevelBlock;
  locale: string;
}

/** One paragraph of a text, for a place outside it. */
export function ReadingCaption({ paragraph, locale }: ReadingCaptionProps) {
  return renderText([paragraph], { locale, links: null, tableLabel: "", isArticle: false });
}

/** An article, a release note or a policy: long rich text in the public look. */
export function ReadingText({
  document,
  links,
  locale,
  firstHeading,
  isArticle = false,
}: ReadingTextProps) {
  const { t } = useTranslation("publicSite");
  const text = useMemo(
    () => readDocument(document, firstHeading).document,
    [document, firstHeading],
  );

  return (
    <div
      className={cn(
        "grid gap-[22px] text-[1.125rem] leading-[1.65] [&>*]:min-w-0 [&_p]:max-w-[40rem]",
        // A row of links brings its own line.
        "[&>hr:has(+[data-link-rows])]:hidden",
        isArticle &&
          "[&>p:first-child]:max-w-[44rem] [&>p:first-child]:text-[clamp(1.3rem,1.15rem+0.6vw,1.6rem)] [&>p:first-child]:leading-[1.45] [&>p:first-child]:tracking-[-0.012em]",
      )}
    >
      <Parts
        blocks={text.content}
        renderer={{ locale, links, tableLabel: t("reading.table"), isArticle }}
      />
    </div>
  );
}
