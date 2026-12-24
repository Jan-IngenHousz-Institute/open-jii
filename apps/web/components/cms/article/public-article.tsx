"use client";

import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import Link from "next/link";
import { useMemo } from "react";

import type { PageBlogPostFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";

import { isVideoAsset } from "../contentful/ctf-video";
import { hasImage, PublicPhoto } from "../public-home/public-photo";
import { present } from "../public-home/types";
import { CalendarDate } from "../reading/calendar-date";
import { readDocument } from "../reading/read-document";
import { ReadingFigure } from "../reading/reading-figure";
import { ReadingLayout } from "../reading/reading-layout";
import { isOpeningPicture, ReadingOpening } from "../reading/reading-opening";
import { ReadingCaption, ReadingText } from "../reading/reading-text";
import type { ReadingLinks } from "../reading/reading-text";
import { readingMinutes } from "../reading/reading-time";
import { SectionList } from "../reading/section-list";
import { readArticleTop } from "./article-top";
import { PublicStory } from "./public-story";

interface PublicArticleProps {
  article: PageBlogPostFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
}

/** Who wrote it, when, and how long it takes to read. */
function Byline({ article, locale }: Pick<PublicArticleProps, "article" | "locale">) {
  const { t } = useTranslation("publicSite");
  const { author, content } = article;

  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-[22px] gap-y-2.5 text-[0.98rem] leading-snug">
      {author?.name && (
        <div className="flex items-center gap-3">
          {author.avatar && (
            <div className="bg-muted size-11 shrink-0 overflow-hidden rounded-full">
              <PublicPhoto image={author.avatar} alt="" focus={null} sizes="44px" />
            </div>
          )}
          <p>
            <span className="text-foreground font-semibold">{author.name.trim()}</span>
            {author.profession && <span className="block">{author.profession}</span>}
          </p>
        </div>
      )}
      <p className="flex flex-wrap gap-x-[22px]">
        <CalendarDate value={article.publishedDate} locale={locale} />
        {content?.json && <span>{t("blog.minutes", { count: readingMinutes(content.json) })}</span>}
      </p>
    </div>
  );
}

/** One blog post between the public header and footer. */
export function PublicArticle({ article: articleData, locale, preview }: PublicArticleProps) {
  const { t } = useTranslation("publicSite");
  const article = useContentfulLiveUpdates(articleData, { skip: !preview, locale });
  const inspectorProps = useContentfulInspectorMode({ entryId: articleData.sys.id, locale });
  const related = present(article.relatedBlogPostsCollection).filter(({ slug }) => slug);

  const cover = article.featuredImage;
  const hasCover = Boolean(cover?.url && isVideoAsset(cover.contentType)) || hasImage(cover);
  const json = article.content?.json;
  const { note, caption, text } = useMemo(
    () => (json ? readArticleTop(json, hasCover) : { note: null, caption: null, text: null }),
    [json, hasCover],
  );
  const sections = useMemo(() => (text ? readDocument(text).sections : []), [text]);
  const captionText = caption && <ReadingCaption paragraph={caption} locale={locale} />;

  return (
    <article>
      <ReadingOpening
        entryId={article.sys.id}
        title={article.title ?? ""}
        summary={article.shortDescription}
        picture={cover}
        caption={captionText}
      >
        <Byline article={article} locale={locale} />
      </ReadingOpening>
      <ReadingLayout aside={<SectionList sections={sections} />}>
        {cover && !isOpeningPicture(cover) && (
          <div className="mb-10">
            <ReadingFigure media={cover} caption={captionText} isFirst />
          </div>
        )}
        {note && (
          <div
            role="note"
            className="bg-muted mb-9 max-w-[40rem] rounded-[14px] px-6 py-5 text-[1.05rem] leading-[1.55]"
          >
            <ReadingCaption paragraph={note} locale={locale} />
          </div>
        )}
        {text && (
          <div {...inspectorProps({ fieldId: "content" })}>
            <ReadingText
              document={text}
              links={article.content?.links as ReadingLinks | undefined}
              locale={locale}
              isArticle
            />
          </div>
        )}
        <p className="mt-[clamp(48px,6vw,80px)]">
          <Link href={`/${locale}/blog`}>{t("blog.all")}</Link>
        </p>
      </ReadingLayout>
      {related.length > 0 && (
        <section className="public-wrap grid gap-10 pb-[calc(var(--public-band)*1.25)]">
          <h2>{t("blog.related")}</h2>
          <div className="grid gap-x-10 gap-y-14 min-[640px]:grid-cols-12">
            {related.map((post, index) => (
              <PublicStory
                key={post.sys.id}
                article={post}
                locale={locale}
                preview={preview}
                look={index === 0 ? "large" : "small"}
                isRelated
                className={
                  index === 0
                    ? "min-[640px]:col-span-7"
                    : "min-[640px]:col-span-4 min-[640px]:col-start-9 min-[640px]:mt-32"
                }
                textClassName="mt-5"
              />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
