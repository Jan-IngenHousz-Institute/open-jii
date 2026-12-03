"use client";

import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import Link from "next/link";
import type { HTMLProps } from "react";

import type { ReferencePageBlogPostFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { CtfImage } from "../contentful/ctf-image";
import { FormatDate } from "../shared/format-date";
import { ArticleAuthor } from "./article-author";

// A tile is a photograph under a fade. The fade dims the image identically in
// light and dark, so it is a scrim, and a scrim carries its own foregrounds rather
// than theme tokens — following the theme would turn it into a near-white wash
// over the photo in light mode. Hoisted so each literal is counted once.
// eslint-disable-next-line no-restricted-syntax -- fixed neutral photo scrim
const tileSurface = "bg-gray-900";
// eslint-disable-next-line no-restricted-syntax -- fixed neutral photo scrim
const tileScrim = "from-gray-900 via-gray-900/40";
// eslint-disable-next-line no-restricted-syntax -- pairs with tileScrim
const tileRing = "inset-ring-gray-900/10";
// eslint-disable-next-line no-restricted-syntax -- pairs with tileScrim
const tileForeground = "text-white";
// eslint-disable-next-line no-restricted-syntax -- pairs with tileScrim
const tileMeta = "text-gray-300";
// eslint-disable-next-line no-restricted-syntax -- pairs with tileScrim
const tileDot = "fill-white/50";

/** Tiles sit in one, two or three columns. */
const TILE_SIZES = "(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw";

interface ArticleTileProps extends HTMLProps<HTMLDivElement> {
  article: ReferencePageBlogPostFieldsFragment;
  locale: string;
  /** When true, render the horizontal (list) layout; otherwise vertical (grid) */
  horizontal?: boolean;
}

export const ArticleTile = ({
  article,
  className,
  locale,
  horizontal = false,
}: ArticleTileProps) => {
  const { featuredImage, publishedDate, slug, title } = useContentfulLiveUpdates(article) as {
    featuredImage?: ReferencePageBlogPostFieldsFragment["featuredImage"];
    publishedDate?: string;
    slug?: string;
    title?: string;
  };

  const safePublishedDate = publishedDate ? new Date(publishedDate) : undefined;
  const inspectorProps = useContentfulInspectorMode({ entryId: article.sys.id });

  // HORIZONTAL
  if (horizontal) {
    return (
      <Link href={`/${locale}/blog/${slug}`} className={cn("flex flex-col", className)}>
        <article
          className={`relative isolate flex h-full min-h-[180px] flex-col overflow-hidden rounded-2xl ${tileSurface}`}
        >
          {/* IMAGE */}
          {featuredImage && (
            <div {...inspectorProps({ fieldId: "featuredImage" })}>
              <CtfImage
                nextImageProps={{
                  sizes: TILE_SIZES,
                  className:
                    "absolute inset-0 -z-10 h-full w-full object-cover pointer-events-none",
                }}
                {...featuredImage}
              />
            </div>
          )}

          {/* GRADIENTS */}
          <div
            className={`pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t ${tileScrim}`}
          />
          <div
            className={`inset-ring pointer-events-none absolute inset-0 -z-10 rounded-2xl ${tileRing}`}
          />

          {/* CONTENT */}
          <div className="relative z-10 mt-auto px-6 pb-6">
            <div
              className={`flex flex-wrap items-center gap-y-1 overflow-hidden text-sm ${tileMeta}`}
            >
              {/* AUTHOR */}
              <div className="mr-8">
                <ArticleAuthor article={article} noAvatar />
              </div>

              <div className="-ml-4 flex items-center gap-x-4">
                <svg viewBox="0 0 2 2" className={`-ml-0.5 h-0.5 w-0.5 flex-none ${tileDot}`}>
                  <circle r="1" cx="1" cy="1" />
                </svg>

                <time {...inspectorProps({ fieldId: "publishedDate" })}>
                  <FormatDate date={safePublishedDate} />
                </time>
              </div>
            </div>

            {title && (
              <h3
                className={`mt-1 text-lg font-semibold leading-6 ${tileForeground}`}
                {...inspectorProps({ fieldId: "title" })}
              >
                {title}
              </h3>
            )}
          </div>
        </article>
      </Link>
    );
  }

  // VERTICAL
  return (
    <Link href={`/${locale}/blog/${slug}`} className={cn("flex flex-col", className)}>
      <article
        className={`relative isolate flex h-[420px] flex-col overflow-hidden rounded-2xl ${tileSurface}`}
      >
        {/* IMAGE */}
        {featuredImage && (
          <div {...inspectorProps({ fieldId: "featuredImage" })}>
            <CtfImage
              nextImageProps={{
                sizes: TILE_SIZES,
                className: "absolute inset-0 -z-10 h-full w-full object-cover pointer-events-none",
              }}
              {...featuredImage}
            />
          </div>
        )}

        {/* GRADIENTS */}
        <div
          className={`pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t ${tileScrim}`}
        />
        <div
          className={`inset-ring pointer-events-none absolute inset-0 -z-10 rounded-2xl ${tileRing}`}
        />

        {/* CONTENT */}
        <div className={`relative z-10 mt-auto px-8 pb-8 ${tileMeta}`}>
          {/* DATE */}
          <time className="text-sm" {...inspectorProps({ fieldId: "publishedDate" })}>
            <FormatDate date={safePublishedDate} />
          </time>

          {/* TITLE */}
          {title && (
            <h3
              className={`mt-1 text-xl font-semibold leading-6 ${tileForeground}`}
              {...inspectorProps({ fieldId: "title" })}
            >
              {title}
            </h3>
          )}

          {/* AUTHOR */}
          <div className="mt-3">
            <ArticleAuthor article={article} isTile />
          </div>
        </div>
      </article>
    </Link>
  );
};
