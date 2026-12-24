"use client";

import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import type { Document } from "@contentful/rich-text-types";
import Link from "next/link";

import type { ComponentReleaseNoteDetailFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";

import { ButtonLink } from "../public-home/button-link";
import { CalendarDate } from "../reading/calendar-date";
import { ReadingFigure } from "../reading/reading-figure";
import { ReadingLayout } from "../reading/reading-layout";
import { isOpeningPicture, ReadingOpening } from "../reading/reading-opening";
import { ReadingText } from "../reading/reading-text";
import type { ReadingLinks } from "../reading/reading-text";
import { useReleaseFacts } from "./release-facts";

interface Neighbor {
  slug: string;
  title: string;
}

interface PublicReleaseNoteProps {
  entry: ComponentReleaseNoteDetailFieldsFragment;
  /** The release before this one in time, and the one after it. */
  older: Neighbor | null;
  newer: Neighbor | null;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview: boolean;
}

function NeighborTile({
  neighbor,
  label,
  locale,
}: {
  neighbor: Neighbor;
  label: string;
  locale: string;
}) {
  return (
    <Link
      href={`/${locale}/releases/${neighbor.slug}`}
      className="group grid content-start gap-1.5 no-underline"
    >
      <span className="text-muted-foreground text-base">{label}</span>
      <span className="text-foreground group-hover:text-primary text-[1.375rem] font-semibold leading-[1.15] group-hover:underline">
        {neighbor.title}
      </span>
    </Link>
  );
}

/** One release note between the public header and footer. */
export function PublicReleaseNote({
  entry: entryData,
  older,
  newer,
  locale,
  preview,
}: PublicReleaseNoteProps) {
  const { t } = useTranslation("navigation");
  const entry = useContentfulLiveUpdates(entryData, { skip: !preview, locale });
  const inspectorProps = useContentfulInspectorMode({ entryId: entryData.sys.id, locale });
  const facts = useReleaseFacts();
  const body = entry.body as { json?: Document; links?: ReadingLinks } | null;

  return (
    <article>
      <ReadingOpening
        entryId={entry.sys.id}
        title={entry.title ?? ""}
        summary={entry.summary}
        picture={entry.media}
      />
      <ReadingLayout
        aside={
          <div className="grid justify-items-start gap-5 text-base leading-snug">
            <p>
              <CalendarDate value={entry.publishedAt} locale={locale} />
              <span className="text-muted-foreground block">{facts(entry)}</span>
            </p>
            <ButtonLink button={entry.cta} locale={locale} className="font-semibold" />
            <Link href={`/${locale}/releases`}>{t("releases.backToReleases")}</Link>
          </div>
        }
      >
        {entry.media && !isOpeningPicture(entry.media) && (
          <div className="mb-10 [&>figure]:mt-0">
            <ReadingFigure media={entry.media} isFirst />
          </div>
        )}
        {body?.json && (
          <div {...inspectorProps({ fieldId: "body" })}>
            <ReadingText document={body.json} links={body.links} locale={locale} />
          </div>
        )}
      </ReadingLayout>
      {(older ?? newer) && (
        <nav
          aria-label={t("releases.heading")}
          className="public-wrap grid gap-x-10 gap-y-8 pb-[calc(var(--public-band)*1.25)] min-[640px]:grid-cols-2"
        >
          {older && (
            <NeighborTile neighbor={older} label={t("releases.previous")} locale={locale} />
          )}
          {newer && <NeighborTile neighbor={newer} label={t("releases.next")} locale={locale} />}
        </nav>
      )}
    </article>
  );
}
