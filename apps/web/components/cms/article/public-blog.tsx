"use client";

import { PhotoOpening, useOpeningPhoto } from "@/components/public-site/photo-opening";
import Link from "next/link";

import type {
  ImageFieldsFragment,
  ReferencePageBlogPostFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { CalendarDate } from "../reading/calendar-date";
import { PublicStory } from "./public-story";

interface PublicBlogProps {
  featured: ReferencePageBlogPostFieldsFragment | null;
  posts: (ReferencePageBlogPostFieldsFragment | null)[];
  photo?: ImageFieldsFragment | null;
  photoAlt?: string | null;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
}

/** Where the stories after the lead stand, two to a row: large and small, then small and large. */
const PLACES = [
  { look: "large", className: "min-[1000px]:col-span-7" },
  {
    look: "small",
    className:
      "max-[639px]:grid max-[639px]:grid-cols-[2fr_3fr] max-[639px]:items-start max-[639px]:gap-4 min-[1000px]:col-start-9 min-[1000px]:col-span-4 min-[1000px]:mt-44",
  },
  {
    look: "small",
    className:
      "max-[639px]:grid max-[639px]:grid-cols-[2fr_3fr] max-[639px]:items-start max-[639px]:gap-4 min-[1000px]:col-span-4 min-[1000px]:mt-28",
  },
  { look: "large", className: "min-[1000px]:col-start-6 min-[1000px]:col-span-7" },
] as const;

/** The posts after these are a plain list. */
const PICTURED_AFTER_LEAD = 6;

/** The blog's list: the lead story rises over the opening photo, the others follow in two sizes. */
export function PublicBlog({ featured, posts, photo, photoAlt, locale, preview }: PublicBlogProps) {
  const { t } = useTranslation("publicSite");
  const opening = useOpeningPhoto(photo);
  const [lead, ...rest] = [
    featured,
    ...posts.filter((post) => post?.slug !== featured?.slug),
  ].filter((post) => post !== null);
  const others = rest.slice(0, PICTURED_AFTER_LEAD);
  const older = rest.slice(PICTURED_AFTER_LEAD);
  const isLastAlone = others.length % 2 === 1;

  return (
    <>
      <PhotoOpening
        title={t("blog.title")}
        {...opening}
        photoAlt={photoAlt}
        className="min-h-[36rem] [--foot:13rem] min-[1000px]:min-h-[52rem] min-[1000px]:[--foot:21rem]"
        titleClassName="text-[clamp(5rem,14vw,12rem)] leading-[0.8] tracking-[-0.045em]"
        photoClassName="object-[50%_8%]"
      />
      <div className="public-wrap relative pb-[var(--public-band)] min-[1000px]:pb-[calc(var(--public-band)*0.75)]">
        {lead && (
          <PublicStory
            article={lead}
            locale={locale}
            preview={preview}
            look="lead"
            hasAuthor
            isOverPhoto={opening.photo !== null}
            className={cn(
              "grid gap-x-10 gap-y-6 min-[1000px]:grid-cols-12 min-[1000px]:items-end",
              opening.photo && "-mt-40 min-[1000px]:mt-0",
            )}
            pictureClassName={cn(
              "min-[1000px]:order-2 min-[1000px]:col-span-7",
              opening.photo && "min-[1000px]:-mt-64",
            )}
            textClassName="min-[1000px]:col-span-5"
          />
        )}
        <div className="mt-[var(--public-band)] grid gap-x-10 gap-y-16 min-[640px]:grid-cols-2 min-[1000px]:grid-cols-12 min-[1000px]:gap-y-28">
          {others.map((post, index) => {
            const isAlone = isLastAlone && index === others.length - 1;
            const { look, className } = PLACES[index % PLACES.length];
            return (
              <PublicStory
                key={post.sys.id}
                article={post}
                locale={locale}
                preview={preview}
                look={isAlone ? "large" : look}
                className={
                  isAlone
                    ? "grid items-center gap-x-10 gap-y-5 min-[640px]:col-span-2 min-[640px]:grid-cols-2 min-[1000px]:col-span-10 min-[1000px]:col-start-2"
                    : className
                }
                textClassName={isAlone ? undefined : look === "small" ? "min-[640px]:mt-5" : "mt-5"}
              />
            );
          })}
        </div>
        {older.length > 0 && (
          <ul className="border-border divide-border mt-[var(--public-band)] divide-y border-t min-[1000px]:ml-[calc(100%/12*2)]">
            {older.map(({ sys, slug, title, publishedDate }) =>
              slug && title ? (
                <li
                  key={sys.id}
                  className="group relative grid gap-x-10 gap-y-1 py-5 min-[640px]:grid-cols-[11rem_1fr] min-[640px]:items-baseline"
                >
                  <span className="text-muted-foreground text-base">
                    <CalendarDate value={publishedDate} locale={locale} />
                  </span>
                  <h2 className="text-[1.5rem] leading-[1.15]">
                    <Link
                      href={`/${locale}/blog/${slug}`}
                      className="text-foreground group-hover:text-primary no-underline after:absolute after:inset-0"
                    >
                      {title}
                    </Link>
                  </h2>
                </li>
              ) : null,
            )}
          </ul>
        )}
      </div>
    </>
  );
}
