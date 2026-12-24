"use client";

import { openingName, OpensIntoPage } from "@/components/public-site/page-transition";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import Link from "next/link";

import type { ReferencePageBlogPostFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { hasImage } from "../public-home/public-photo";
import { CalendarDate } from "../reading/calendar-date";
import { CoverPicture, isDrawing } from "../reading/cover-picture";
import { besidePictureSize } from "../reading/reading-opening";

const LOOKS = {
  lead: {
    // Its size depends on its length.
    title: "",
    summary: "text-[1.3125rem] leading-[1.45]",
    sizes: "(min-width: 1000px) 56vw, 100vw",
  },
  large: {
    title: "text-[clamp(1.875rem,1.3rem+1.6vw,2.625rem)] leading-[1.04]",
    summary: "text-[1.1875rem]",
    sizes: "(min-width: 1000px) 56vw, 100vw",
  },
  small: {
    title: "text-[1.375rem] leading-[1.1] min-[640px]:text-[1.625rem]",
    summary: "text-[1.0625rem] max-[639px]:hidden",
    sizes: "(min-width: 1000px) 34vw, (min-width: 640px) 50vw, 100vw",
  },
};

interface PublicStoryProps {
  article: ReferencePageBlogPostFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
  look: keyof typeof LOOKS;
  hasAuthor?: boolean;
  /** Below another article, which may be linked to itself: it has a section title above it, and its
      picture does not grow into the page. */
  isRelated?: boolean;
  /** The picture lies partly over a photo, so a cover without a background brings the page's. */
  isOverPhoto?: boolean;
  className?: string;
  pictureClassName?: string;
  textClassName?: string;
}

/** One post in the blog's list. Its size says how much it matters, and all of it is one link. */
export function PublicStory({
  article: articleData,
  locale,
  preview,
  look,
  hasAuthor = false,
  isRelated = false,
  isOverPhoto = false,
  className,
  pictureClassName,
  textClassName,
}: PublicStoryProps) {
  const article = useContentfulLiveUpdates(articleData, { skip: !preview, locale });
  const { featuredImage: image } = article;
  if (!article.slug || !article.title) return null;
  const { title, summary, sizes } = LOOKS[look];
  const Heading = isRelated ? "h3" : "h2";
  const picture = hasImage(image) && <CoverPicture image={image} alt="" sizes={sizes} />;

  return (
    <article className={cn("group relative min-w-0", className)}>
      {hasImage(image) && (
        // In its own proportions, because a cover may be a screenshot or hold words.
        <div
          className={cn(
            "relative",
            isOverPhoto && "bg-background",
            // The padding goes around the frame: a drawing lays itself out by the frame's shape.
            isOverPhoto && isDrawing(image) && "box-content rounded-[14px] p-4 min-[1000px]:p-7",
            !isDrawing(image) &&
              "after:border-foreground/10 overflow-hidden rounded-[14px] after:pointer-events-none after:absolute after:inset-0 after:rounded-[14px] after:border",
            pictureClassName,
          )}
          style={{ aspectRatio: `${Math.min(Math.max(image.width / image.height, 1.3), 1.8)}` }}
        >
          {isRelated ? (
            picture
          ) : (
            <OpensIntoPage name={openingName.picture(article.sys.id)}>{picture}</OpensIntoPage>
          )}
        </div>
      )}
      <div className={cn("grid gap-3", textClassName)}>
        <div className="text-muted-foreground text-base">
          <CalendarDate value={article.publishedDate} locale={locale} />
        </div>
        <Heading
          className={cn(
            title,
            look === "lead" &&
              cn(besidePictureSize(article.title), "leading-[1.04] tracking-[-0.03em]"),
          )}
        >
          <Link
            href={`/${locale}/blog/${article.slug}`}
            className="text-foreground group-hover:text-primary focus-visible:after:outline-ring focus-visible:after:outline-solid no-underline after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-[3px] focus-visible:after:outline-offset-[6px]"
          >
            {article.title}
          </Link>
        </Heading>
        {article.shortDescription && <p className={summary}>{article.shortDescription}</p>}
        {hasAuthor && article.author?.name && (
          <p className="text-muted-foreground text-base">{article.author.name.trim()}</p>
        )}
      </div>
    </article>
  );
}
