import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { publicNavigationHref } from "@/components/navigation/public-navigation-links";
import { useLocale } from "@/hooks/useLocale";
import * as React from "react";
import Markdown from "react-markdown";
import type { Components, ExtraProps, Options } from "react-markdown";
import remarkGfm from "remark-gfm";

import { ASSISTANT_MARKS } from "@repo/api/domains/assistant/assistant-answer";
import { useTranslation } from "@repo/i18n";

import { SourceChip } from "./parts/source-part";

// "~400 ppm" means about 400, so one tilde strikes nothing through.
const PLUGINS: Options["remarkPlugins"] = [[remarkGfm, { singleTilde: false }]];
const MARKS = new RegExp(` *${ASSISTANT_MARKS.source}`);
const IS_PLATFORM = /^\/[^/]+\/platform(?:[/?#]|$)/;

/**
 * The address within openJII that `href` leads to, or null for anywhere else. The model wrote it,
 * so it is read as the browser would read it and not by how it begins.
 */
export function platformPath(href: string | undefined, locale: string): string | null {
  const { origin } = window.location;
  if (!href || !URL.canParse(href, origin)) return null;
  const url = new URL(href, origin);
  if (url.origin !== origin || url.username || url.password) return null;

  const path = publicNavigationHref(`${url.pathname}${url.search}${url.hash}`, locale);
  return path && IS_PLATFORM.test(path) ? path : null;
}

/** An address from the model could carry private data to another site, so it stays text. */
function AddressText({ label, address }: { label: React.ReactNode; address: string | undefined }) {
  const isNamed = address && !address.startsWith("#") && address !== label;
  return (
    <>
      {label}
      {isNamed && ` (${address})`}
    </>
  );
}

function AnswerLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const path = platformPath(href, useLocale());
  if (!path) return <AddressText label={children} address={href} />;
  return (
    // Without a prefetch, so that the text alone never makes the browser ask for anything.
    <DepartureLink
      href={path}
      prefetch={false}
      className="text-primary font-medium underline underline-offset-2"
    >
      {children}
    </DepartureLink>
  );
}

/** A table or code that is wider than the panel, so that the keys can scroll it. */
function ScrollFrame({ kind, children }: { kind: "table" | "code"; children: React.ReactNode }) {
  const { t } = useTranslation("assistant");
  return (
    <div
      role="group"
      aria-label={t(`answer.${kind}`)}
      tabIndex={0}
      className="focus-visible:ring-ring/50 overflow-x-auto rounded-md outline-none focus-visible:ring-2"
    >
      {children}
    </div>
  );
}

type Parent = Pick<NonNullable<ExtraProps["node"]>, "children">;

/**
 * Turns each mark into a `cite`, also in code and in HTML that is shown as text. A link cannot hold
 * the button of one, so what stands in a link goes into `afterLink`.
 */
function citeMarks(parent: Parent, afterLink?: Parent["children"]) {
  parent.children = parent.children.flatMap((child): Parent["children"] => {
    if (child.type === "comment") return [child];
    if (child.type === "element") {
      const after: Parent["children"] = [];
      const isLink = child.tagName === "a";
      citeMarks(child, isLink ? after : afterLink);
      return [child, ...after];
    }
    // Every second piece is the number of a mark.
    return child.value.split(MARKS).flatMap((value, index): Parent["children"] => {
      if (index % 2 === 0) return [{ ...child, value }];
      const number = { type: "text" as const, value };
      const cite = {
        type: "element" as const,
        tagName: "cite",
        properties: {},
        children: [number],
      };
      if (!afterLink) return [cite];
      afterLink.push(cite);
      return [];
    });
  });
}

const CITE_MARKS: Options["rehypePlugins"] = [() => (tree: Parent) => citeMarks(tree)];

const COMPONENTS: Components = {
  cite: ({ children }) => <SourceChip mark={Number(children)} />,
  a: ({ href, children }) => <AnswerLink href={href}>{children}</AnswerLink>,
  img: ({ alt, src }) => (
    <AddressText
      label={alt?.replace(ASSISTANT_MARKS, "")}
      address={typeof src === "string" ? src : undefined}
    />
  ),
  // Below the panel's own heading and the turn's.
  h1: ({ children }) => <h4>{children}</h4>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h5>{children}</h5>,
  h4: ({ children }) => <h6>{children}</h6>,
  h5: ({ children }) => <h6>{children}</h6>,
  table: ({ children }) => (
    <ScrollFrame kind="table">
      <table>{children}</table>
    </ScrollFrame>
  ),
  pre: ({ children }) => (
    <ScrollFrame kind="code">
      <pre>{children}</pre>
    </ScrollFrame>
  ),
};

/** The model's Markdown, without HTML, images or a way out of openJII. */
export const AssistantMarkdown = React.memo(function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="wrap-anywhere [&_code]:bg-muted [&_pre]:bg-muted [&_blockquote]:text-muted-foreground [&_th]:text-muted-foreground [&_table]:wrap-break-word flex flex-col gap-2.5 text-sm leading-6 [&_:is(h4,h5,h6)]:font-semibold [&_:is(ol,ul)]:flex [&_:is(ol,ul)]:flex-col [&_:is(ol,ul)]:gap-1 [&_:is(ol,ul)]:pl-5 [&_:is(td,th)]:border-b [&_:is(td,th)]:py-1.5 [&_:is(td,th)]:pr-4 [&_:is(td,th)]:text-left [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs [&_ol]:list-decimal [&_pre]:w-max [&_pre]:min-w-full [&_pre]:rounded-md [&_pre]:p-3 [&_pre_code]:p-0 [&_table]:min-w-full [&_table]:tabular-nums [&_td]:align-top [&_th]:font-medium [&_ul]:list-disc">
      <Markdown remarkPlugins={PLUGINS} rehypePlugins={CITE_MARKS} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
});
