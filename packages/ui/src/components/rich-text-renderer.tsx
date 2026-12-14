"use client";

import "quill/dist/quill.snow.css";
import React, { useMemo } from "react";

import { sanitizeRichText } from "../lib/sanitize-rich-text";
import { cn } from "../lib/utils";

// Editor output is a run of its blocks, whose opening tags may carry attributes. Quill's code blocks are divs.
const EDITOR_BLOCKS =
  /^\s*<(p|h[1-6]|ol|ul|blockquote|pre|div)(\s[^<>]*)?>[\s\S]*<\/(p|h[1-6]|ol|ul|blockquote|pre|div)>\s*$/i;

interface RichTextRendererProps {
  content: string;
  className?: string;
  truncate?: boolean;
  maxLines?: number;
}

export function RichTextRenderer({
  content,
  className,
  truncate,
  maxLines,
}: RichTextRendererProps) {
  // Check for common HTML tags that Quill editor produces
  const htmlTags = [
    "<p>",
    "<a>",
    "<blockquote>",
    "<code>",
    "<pre>",
    "<br>",
    "<strong>",
    "<em>",
    "<ul>",
    "<ol>",
    "<h1>",
    "<h2>",
  ];
  const isRichText = EDITOR_BLOCKS.test(content) || htmlTags.some((tag) => content.includes(tag));
  const sanitized = useMemo(
    () => (isRichText ? sanitizeRichText(content) : ""),
    [content, isRichText],
  );

  if (!content || content === "<p><br></p>") {
    return <p className="text-muted-foreground text-sm italic">No description provided</p>;
  }

  const lineClampStyle = truncate ? { WebkitLineClamp: maxLines } : {};

  if (!isRichText) {
    // The same clamp the rich-text branch gets. This branch used to drop
    // `truncate`/`maxLines`, so a clamp held only if the author used a rich editor.
    return (
      <p
        className={cn("text-sm", className)}
        style={
          truncate
            ? {
                ...lineClampStyle,
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }
            : undefined
        }
      >
        {content}
      </p>
    );
  }

  return (
    <>
      <div
        className={cn(
          `ql-editor rich-text-renderer ${truncate ? "rich-text-renderer-truncate" : ""}`,
          className,
        )}
        style={lineClampStyle}
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
      <style
        dangerouslySetInnerHTML={{
          __html: `
          .rich-text-renderer {
            padding: 8px 0;
            border: none;
            line-height: 1.5;
            word-break: break-word;
            overflow-wrap: break-word;
            white-space: normal;
            min-width: 0;
            cursor: inherit;
          }
          
          .rich-text-renderer * {
            cursor: inherit;
          }

          .rich-text-renderer-truncate {
            display: -webkit-box;
            -webkit-box-orient: vertical;
            overflow: hidden;
            padding: 0;
          }

          .rich-text-renderer-truncate * {
            margin: 0 !important;
            padding: 0 !important;
          }

          .rich-text-renderer-truncate p,
          .rich-text-renderer-truncate ul,
          .rich-text-renderer-truncate ol,
          .rich-text-renderer-truncate li,
          .rich-text-renderer-truncate h1,
          .rich-text-renderer-truncate h2,
          .rich-text-renderer-truncate h3,
          .rich-text-renderer-truncate h4,
          .rich-text-renderer-truncate h5,
          .rich-text-renderer-truncate h6,
          .rich-text-renderer-truncate div {
            display: block !important;
          }

          .rich-text-renderer-truncate ul,
          .rich-text-renderer-truncate ol {
            padding-left: 20px !important;
          }

          .rich-text-renderer-truncate li {
            display: list-item !important;
          }

          .rich-text-renderer-truncate br {
            display: none;
          }

          .rich-text-renderer-truncate img {
            display: none !important;
          }

          .rich-text-renderer h1 {
            font-size: 1.5em;
            font-weight: 600;
            margin: 0.5em 0;
          }

          .rich-text-renderer h2 {
            font-size: 1.25em;
            font-weight: 600;
            margin: 0.5em 0;
          }

          .rich-text-renderer h3 {
            font-size: 1.1em;
            font-weight: 600;
            margin: 0.5em 0;
          }

          .rich-text-renderer strong {
            font-weight: bold;
          }

          .rich-text-renderer em {
            font-style: italic;
          }

          .rich-text-renderer u {
            text-decoration: underline;
          }

          .rich-text-renderer ol,
          .rich-text-renderer ul {
            margin-left: 1.2em;
            padding-left: 0;
          }

          .rich-text-renderer li {
            margin: 0.3em 0;
            padding-left: 0.3em;
          }

          .rich-text-renderer a {
            color: var(--primary);
            text-decoration: underline;
          }

          .rich-text-renderer a:hover {
            color: var(--primary);
            opacity: 0.85;
          }

          .rich-text-renderer code {
            background-color: var(--muted);
            padding: 2px 4px;
            border-radius: 3px;
            font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', 'Courier New', monospace;
            font-size: 0.9em;
            color: var(--foreground);
          }

          .rich-text-renderer pre {
            background-color: var(--muted);
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 8px;
            margin: 8px 0;
            overflow-x: auto;
            font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', 'Courier New', monospace;
            font-size: 0.9em;
            line-height: 1.4;
          }

          .rich-text-renderer blockquote {
            border-left: 3px solid var(--border);
            margin: 12px 0;
            padding: 8px 12px;
            color: var(--muted-foreground);
            font-style: italic;
            background-color: var(--muted);
            border-radius: 0 4px 4px 0;
          }

          .rich-text-renderer p {
            margin: 0.4em 0;
          }

          .rich-text-renderer p:first-child {
            margin-top: 0;
          }

          .rich-text-renderer p:last-child {
            margin-bottom: 0;
          }
        `,
        }}
      />
    </>
  );
}
