"use client";

import { openingName, OpensIntoPage } from "@/components/public-site/page-transition";
import { SceneOpening } from "@/components/public-site/scene-opening";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import Link from "next/link";
import { useState } from "react";

import type {
  ComponentReleaseNoteFieldsFragment,
  ImageFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { isVideoAsset } from "../contentful/ctf-video";
import { hasImage, PublicPhoto } from "../public-home/public-photo";
import { CalendarDate, formatCalendarDate } from "../reading/calendar-date";
import { normalizeCategory, RELEASE_CATEGORIES } from "./category";
import type { ReleaseCategory } from "./category";
import { useReleaseFacts } from "./release-facts";

interface ReleaseProps {
  entry: ComponentReleaseNoteFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
}

function ReleaseLink({ slug, title, locale }: { slug: string; title: string; locale: string }) {
  return (
    <Link
      href={`/${locale}/releases/${slug}`}
      className="text-foreground group-hover:text-primary focus-visible:after:outline-ring focus-visible:after:outline-solid no-underline after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-[3px] focus-visible:after:outline-offset-[6px] group-hover:underline"
    >
      {title}
    </Link>
  );
}

/** The newest release, on the opening's card. */
function LatestRelease({ entry: entryData, locale, preview }: ReleaseProps) {
  const entry = useContentfulLiveUpdates(entryData, { skip: !preview, locale });
  const facts = useReleaseFacts();
  if (!entry.slug || !entry.title) return null;

  return (
    <article className="bg-card text-card-foreground group relative rounded-2xl p-[clamp(1.5rem,2.2vw,2.25rem)] shadow-[0_10px_60px_color-mix(in_srgb,var(--brand-chrome)_30%,transparent)]">
      <p className="text-muted-foreground text-base">
        <CalendarDate value={entry.publishedAt} locale={locale} />
      </p>
      <h2 className="mt-1.5 text-[clamp(1.75rem,1.3rem+1.2vw,2.25rem)] leading-[1.08]">
        <ReleaseLink slug={entry.slug} title={entry.title} locale={locale} />
      </h2>
      {entry.summary && <p className="mt-3 text-pretty">{entry.summary}</p>}
      <p className="text-muted-foreground mt-3 text-base">{facts(entry)}</p>
    </article>
  );
}

function Release({ entry: entryData, locale, preview }: ReleaseProps) {
  const entry = useContentfulLiveUpdates(entryData, { skip: !preview, locale });
  const facts = useReleaseFacts();
  if (!entry.slug || !entry.title) return null;
  const { media } = entry;
  const hasPicture = hasImage(media) && !isVideoAsset(media.contentType);

  return (
    <li
      className={cn(
        "group relative grid items-center gap-x-10 gap-y-5",
        hasPicture && "min-[768px]:grid-cols-[6fr_7fr]",
      )}
    >
      <div>
        <p className="text-muted-foreground text-base">
          <CalendarDate value={entry.publishedAt} locale={locale} />
        </p>
        <h3
          className={cn(
            "mt-1 text-pretty leading-[1.12]",
            hasPicture ? "text-[clamp(1.625rem,1.2rem+1.3vw,2.25rem)]" : "text-[1.5rem]",
          )}
        >
          <ReleaseLink slug={entry.slug} title={entry.title} locale={locale} />
        </h3>
        {entry.summary && <p className="mt-2.5 max-w-[62ch] text-pretty">{entry.summary}</p>}
        <p className="text-muted-foreground mt-2 text-base">{facts(entry)}</p>
      </div>
      {hasPicture && (
        <OpensIntoPage name={openingName.picture(entry.sys.id)}>
          <div className="after:border-foreground/10 relative aspect-[16/10] overflow-hidden rounded-lg after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:border">
            <PublicPhoto image={media} alt="" focus="top" sizes="(min-width: 768px) 40vw, 100vw" />
          </div>
        </OpensIntoPage>
      )}
    </li>
  );
}

/** The releases by the month they came out in, in the order they are given. */
function byMonth(entries: ComponentReleaseNoteFieldsFragment[]) {
  return entries.reduce<{ month: string; entries: ComponentReleaseNoteFieldsFragment[] }[]>(
    (months, entry) => {
      const month = String(entry.publishedAt).slice(0, 7);
      const last = months.at(-1);
      if (last?.month === month) last.entries.push(entry);
      else months.push({ month, entries: [entry] });
      return months;
    },
    [],
  );
}

interface PublicReleasesProps {
  /** All active release notes, newest first. */
  entries: ComponentReleaseNoteFieldsFragment[];
  photo?: ImageFieldsFragment | null;
  photoAlt?: string | null;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
}

/** The public changelog: the latest release on the opening, the ones before it along the months. */
export function PublicReleases({ entries, photo, photoAlt, locale, preview }: PublicReleasesProps) {
  const { t } = useTranslation("navigation");
  const { t: tPublic } = useTranslation("publicSite");
  const [shownKind, setShownKind] = useState<ReleaseCategory | "all">("all");
  const kindOf = (entry: ComponentReleaseNoteFieldsFragment) => normalizeCategory(entry.category);
  const kinds = RELEASE_CATEGORIES.filter((kind) =>
    entries.some((entry) => kindOf(entry) === kind),
  );
  // A reader who asks for one kind gets all of it, also the one that is on the opening.
  const shown =
    shownKind === "all" ? entries.slice(1) : entries.filter((entry) => kindOf(entry) === shownKind);
  const latest = entries.at(0);

  return (
    <>
      <SceneOpening
        title={t("releases.heading")}
        intro={t("releases.subheading")}
        photo={photo}
        photoAlt={photoAlt}
        titleOn="dark-photo"
        sceneClassName="max-[930px]:[--scene-dissolve:9rem] max-[930px]:[--scene-photo-height:max(36rem,80vw)] min-[930px]:[--scene-height:max(50rem,44vw)]"
        photoClassName="object-[50%_62%] dark:object-[50%_35%]"
      >
        {latest && <LatestRelease entry={latest} locale={locale} preview={preview} />}
      </SceneOpening>
      <div className="public-wrap grid gap-[clamp(40px,5vw,72px)] pb-[calc(var(--public-band)*1.25)] pt-[clamp(40px,5vw,72px)]">
        {entries.length === 0 && (
          <div className="grid gap-3">
            <h2>{t("releases.emptyTitle")}</h2>
            <p>{t("releases.emptyDescription")}</p>
          </div>
        )}
        {kinds.length > 1 && (
          <div
            role="group"
            aria-label={tPublic("releases.filter")}
            className="flex flex-wrap gap-2.5 text-[1.0625rem] [@media(scripting:none)]:hidden"
          >
            {(["all", ...kinds] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={shownKind === kind}
                onClick={() => setShownKind(kind)}
                className="border-muted-foreground hover:border-foreground aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background min-h-11 rounded-lg border-[1.5px] px-4 pb-1 pt-1.5 font-semibold leading-tight"
              >
                {kind === "all" ? t("releases.filterAll") : t(`whatsNew.category.${kind}`)}
              </button>
            ))}
          </div>
        )}
        <div>
          {byMonth(shown).map(({ month, entries: released }) => {
            const part = (options: Intl.DateTimeFormatOptions) =>
              formatCalendarDate(`${month}-01`, locale, options);
            return (
              <section key={month} className="group/month grid min-[1000px]:grid-cols-[3fr_9fr]">
                <h2 className="max-[999px]:border-border max-[999px]:border-l max-[999px]:pb-6 max-[999px]:pl-6 min-[1000px]:sticky min-[1000px]:top-8 min-[1000px]:self-start min-[1000px]:pb-16">
                  {part({ month: "long" })}{" "}
                  <span className="text-muted-foreground font-normal min-[1000px]:block min-[1000px]:text-[1.375rem]">
                    {part({ year: "numeric" })}
                  </span>
                </h2>
                <ol className="border-border grid gap-14 border-l pb-16 pl-6 group-last/month:pb-0 min-[1000px]:pb-24 min-[1000px]:pl-12">
                  {released.map((entry) => (
                    <Release key={entry.sys.id} entry={entry} locale={locale} preview={preview} />
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
