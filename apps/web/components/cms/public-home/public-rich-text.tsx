import { publicNavigationHref } from "@/components/navigation/public-navigation-links";
import { fillRichText } from "@/lib/public-plots/fill-placeholders";
import { documentToReactComponents } from "@contentful/rich-text-react-renderer";
import type { Options } from "@contentful/rich-text-react-renderer";
import type { Document } from "@contentful/rich-text-types";
import { BLOCKS, INLINES, MARKS } from "@contentful/rich-text-types";
import Link from "next/link";

const renderOptions = (locale: string): Options => ({
  renderMark: {
    [MARKS.BOLD]: (text) => <strong className="font-semibold">{text}</strong>,
    [MARKS.ITALIC]: (text) => <em>{text}</em>,
  },
  renderNode: {
    [BLOCKS.PARAGRAPH]: (_node, children) => <p>{children}</p>,
    [BLOCKS.UL_LIST]: (_node, children) => <ul className="grid gap-2.5">{children}</ul>,
    [BLOCKS.OL_LIST]: (_node, children) => (
      <ol className="grid list-decimal gap-2.5 pl-6">{children}</ol>
    ),
    [BLOCKS.LIST_ITEM]: (_node, children) => <li className="[&>p]:max-w-none">{children}</li>,
    [INLINES.HYPERLINK]: (node, children) => {
      const { uri } = node.data as { uri?: string };
      const href = uri ? publicNavigationHref(uri, locale) : null;
      return href ? <Link href={href}>{children}</Link> : children;
    },
  },
});

/** Contentful rich text in the public look, with its placeholders filled. */
export function PublicRichText({ document, locale }: { document: Document; locale: string }) {
  return documentToReactComponents(fillRichText(document, locale), renderOptions(locale));
}

/** The first paragraph as plain text, with its placeholders filled. */
export function firstParagraph(document: Document | null | undefined, locale: string) {
  const text = (node: { nodeType: string }): string => {
    if ("value" in node) return String(node.value);
    return "content" in node ? (node.content as { nodeType: string }[]).map(text).join("") : "";
  };
  const [first] = document ? fillRichText(document, locale).content : [];
  return first ? text(first).trim() : "";
}

/** Whether a rich text field has anything to read. A cleared field keeps one empty paragraph. */
export function hasText(document: Document | null | undefined): document is Document {
  const hasWords = (node: { nodeType: string }): boolean =>
    "value" in node
      ? String(node.value).trim() !== ""
      : "content" in node && (node.content as { nodeType: string }[]).some(hasWords);
  return document != null && hasWords(document);
}

/** Takes the quote blocks out of a document, so that a section can set them apart from its text. */
export function splitQuotes(document: Document) {
  const only = (quotes: boolean): Document => ({
    ...document,
    content: document.content.filter((node) => (node.nodeType === BLOCKS.QUOTE) === quotes),
  });
  return { quotes: only(true), rest: only(false) };
}
