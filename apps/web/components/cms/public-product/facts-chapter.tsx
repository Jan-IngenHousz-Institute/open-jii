import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";

import { ButtonLink } from "../public-home/button-link";
import { FoldingRow } from "../public-home/folding-row";
import { hasText, PublicRichText } from "../public-home/public-rich-text";
import type { ChapterProps } from "./chapter-text";
import { partsOf } from "./chapter-text";

export function factRows(chapter: ChapterProps["chapter"], locale: string) {
  return partsOf(chapter, locale).filter((part) => hasText(part.text?.json));
}

export function FactsChapter({ chapter, locale }: ChapterProps) {
  return (
    <div className="public-wrap grid gap-y-9 min-[1000px]:gap-y-14">
      <h2
        id={`${chapter.sys.id}-title`}
        className="text-[clamp(2rem,1.3rem+2.7vw,3.75rem)] leading-[1.05]"
      >
        {fillPlaceholders(chapter.title, locale)}
      </h2>
      <div className="grid items-start gap-x-[clamp(32px,5vw,80px)] min-[1000px]:grid-cols-2">
        {factRows(chapter, locale).map((part) => (
          <FoldingRow key={part.sys.id} title={fillPlaceholders(part.title, locale)}>
            {part.text && (
              <div className="grid gap-3 pt-2">
                <PublicRichText document={part.text.json} locale={locale} />
              </div>
            )}
            <p className="empty:hidden">
              <ButtonLink button={part.link} locale={locale} />
            </p>
          </FoldingRow>
        ))}
      </div>
    </div>
  );
}
