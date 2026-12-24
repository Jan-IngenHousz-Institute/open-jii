import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import type { ReactNode } from "react";

import type { PublicProductFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { ButtonLink } from "../public-home/button-link";
import { PublicRichText } from "../public-home/public-rich-text";
import { present } from "../public-home/types";
import type { ProductFeature } from "../public-home/types";

type ProductPage = NonNullable<PublicProductFieldsFragment["productPage"]>;

export type Chapter = NonNullable<NonNullable<ProductPage["partsCollection"]>["items"][number]>;

export interface ChapterProps {
  chapter: Chapter;
  locale: string;
}

/** The parts of a chapter that have a title. */
export const partsOf = (chapter: Chapter, locale: string) =>
  present(chapter.partsCollection).filter(({ title }) => fillPlaceholders(title, locale));

/** What opens every chapter: its title, its text and its link. */
export function ChapterText({
  chapter,
  locale,
  className,
  titleClassName,
  children,
}: ChapterProps & { className?: string; titleClassName?: string; children?: ReactNode }) {
  return (
    <div
      className={cn(
        "grid content-start gap-4 text-[clamp(1.125rem,1rem+0.4vw,1.3125rem)] leading-[1.5]",
        className,
      )}
    >
      <h2
        id={`${chapter.sys.id}-title`}
        className={cn("text-[clamp(2rem,1.3rem+2.7vw,3.75rem)] leading-[1.05]", titleClassName)}
      >
        {fillPlaceholders(chapter.title, locale)}
      </h2>
      {children ??
        (chapter.text && <PublicRichText document={chapter.text.json} locale={locale} />)}
      <p className="empty:hidden">
        <ButtonLink button={chapter.link} locale={locale} />
      </p>
    </div>
  );
}

/** One thing inside a chapter. */
export function PartText({
  part,
  locale,
  className,
}: {
  part: ProductFeature;
  locale: string;
  className?: string;
}) {
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <h3>{fillPlaceholders(part.title, locale)}</h3>
      {part.text && <PublicRichText document={part.text.json} locale={locale} />}
      <p className="empty:hidden">
        <ButtonLink button={part.link} locale={locale} />
      </p>
    </div>
  );
}
