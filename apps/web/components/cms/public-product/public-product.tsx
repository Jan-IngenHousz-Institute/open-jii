"use client";

import { publicNavigationHref } from "@/components/navigation/public-navigation-links";
import { PhotoOpening, useOpeningPhoto } from "@/components/public-site/photo-opening";
import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import type { ComponentType } from "react";

import type { PublicProductFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { ButtonLink, GoldButtonLink } from "../public-home/button-link";
import { PublicRichText } from "../public-home/public-rich-text";
import { present } from "../public-home/types";
import { PublicNextStep } from "../public-next-step";
import { ApiChapter } from "./api-chapter";
import { AssistantsChapter } from "./assistants-chapter";
import type { Chapter, ChapterProps } from "./chapter-text";
import { DataChapter } from "./data-chapter";
import { factRows, FactsChapter } from "./facts-chapter";
import { PhoneChapter } from "./phone-chapter";
import { PlainChapter } from "./plain-chapter";
import openingStyles from "./product-opening.module.css";
import { SensorsChapter } from "./sensors-chapter";
import { WebChapter } from "./web-chapter";

const FACTS = "facts";
const ASSISTANTS = "assistants";

const LAYOUT = new Map<string, ComponentType<ChapterProps>>([
  ["web-platform", WebChapter],
  ["phone-app", PhoneChapter],
  ["sensors", SensorsChapter],
  ["data-and-sharing", DataChapter],
  ["api", ApiChapter],
  [ASSISTANTS, AssistantsChapter],
  [FACTS, FactsChapter],
]);

/** A chapter's link target. An editor may leave the anchor empty, and the entry's id is no address. */
const anchorOf = (chapter: Chapter) => chapter.anchor?.trim() ?? "";

/** The first chapter with an anchor keeps it, and each later one gets a number no other has. */
function withTargets<T extends { anchor: string }>(chapters: T[]) {
  const names = new Set(chapters.map(({ anchor }) => anchor));
  const given = new Set<string>();
  return chapters.map((chapter) => {
    const { anchor } = chapter;
    let target = anchor;
    for (let n = 2; target && given.has(target); n++) {
      const numbered = `${anchor}-${n}`;
      if (!names.has(numbered)) target = numbered;
    }
    given.add(target);
    return { ...chapter, target };
  });
}

interface PublicProductProps {
  page: NonNullable<PublicProductFieldsFragment["productPage"]>;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
  /** Whether there is an assistant page. Without it the page says nothing about assistants. */
  hasAssistant: boolean;
}

/**
 * The Product page between its header and footer: what openJII is, a list of the chapters, and then
 * the chapters in the editors' order. The anchor of a chapter chooses its layout.
 */
export function PublicProduct({
  page: pageData,
  locale,
  preview = false,
  hasAssistant,
}: PublicProductProps) {
  const { t } = useTranslation("publicSite");
  const page = useContentfulLiveUpdates(pageData, { skip: !preview, locale });

  const chapters = withTargets(
    present(page.partsCollection)
      .map((chapter) => ({
        chapter,
        anchor: anchorOf(chapter),
        title: fillPlaceholders(chapter.title, locale),
      }))
      .filter(
        ({ title, anchor, chapter }) =>
          title &&
          (hasAssistant || anchor !== ASSISTANTS) &&
          (anchor !== FACTS || factRows(chapter, locale).length > 0),
      ),
  );
  const next = chapters.find(({ anchor }) => anchor === FACTS)?.chapter.link ?? null;
  const showNext = next?.label?.trim() && next.url && publicNavigationHref(next.url, locale);
  const listed = chapters.filter(({ target }) => target);
  const opening = useOpeningPhoto(page.image);

  return (
    <>
      <PhotoOpening
        title={fillPlaceholders(page.title, locale)}
        {...opening}
        photoAlt={page.imageAlt}
        className={cn(
          openingStyles.opening,
          "min-h-[clamp(33rem,86svh,58rem)] [--foot:clamp(11rem,26svh,17rem)] min-[1000px]:min-h-[clamp(38rem,92svh,64rem)]",
        )}
        titleClassName="max-w-[9em] text-[clamp(2.75rem,1.4rem+5.4vw,6rem)] leading-none"
        // The fade of a narrow light page has to land on leaves and soil, not on gray cloth.
        photoClassName="object-[26%_50%] dark:object-[62%_50%] min-[1000px]:object-[50%_42%] min-[1000px]:dark:object-[50%_42%]"
      />
      <div className="public-wrap grid gap-x-[clamp(40px,8vw,128px)] gap-y-10 min-[1000px]:grid-cols-[5fr_6fr]">
        <div className="grid content-start justify-items-start gap-7 text-[clamp(1.1875rem,1.05rem+0.6vw,1.5rem)] leading-[1.45]">
          {page.text && <PublicRichText document={page.text.json} locale={locale} />}
          <GoldButtonLink button={page.link} locale={locale} />
        </div>
        {listed.length > 1 && (
          <nav aria-label={t("reading.sections")}>
            <ul className="columns-2 gap-x-8 min-[1000px]:gap-x-12">
              {listed.map(({ chapter, target, title }) => (
                <li key={chapter.sys.id} className="break-inside-avoid">
                  <a
                    href={`#${target}`}
                    className="block py-2 text-[clamp(1.1875rem,0.95rem+1.05vw,1.75rem)] font-semibold leading-tight tracking-tight no-underline hover:underline"
                  >
                    {fillPlaceholders(chapter.subtitle, locale) || title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      <div
        className={cn(
          "grid gap-[calc(var(--public-band)*1.35)] pt-[calc(var(--public-band)*1.1)] *:min-w-0",
          !showNext && "pb-[calc(var(--public-band)*1.25)]",
        )}
      >
        {chapters.map(({ chapter, anchor, target }) => {
          const Layout = LAYOUT.get(anchor) ?? PlainChapter;
          return (
            <section
              key={chapter.sys.id}
              id={target || undefined}
              aria-labelledby={`${chapter.sys.id}-title`}
              className="scroll-mt-[calc(var(--public-header)+1.5rem)]"
            >
              <Layout chapter={chapter} locale={locale} />
            </section>
          );
        })}
      </div>
      {showNext && (
        <PublicNextStep title={<ButtonLink button={next} locale={locale} />}>
          <GoldButtonLink button={page.link} locale={locale} />
        </PublicNextStep>
      )}
    </>
  );
}
