import { hasScreen, ProductScreen } from "../public-home/product-screen";
import { hasText, PublicRichText, splitQuotes } from "../public-home/public-rich-text";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";

/** A question that one can ask, in large type, beside what connecting an assistant means. */
export function AssistantsChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);
  const { quotes, rest } = chapter.text
    ? splitQuotes(chapter.text.json)
    : { quotes: null, rest: null };

  return (
    <div className="public-wrap grid items-start gap-x-[clamp(40px,7vw,112px)] gap-y-10 min-[1000px]:grid-cols-[5fr_6fr]">
      <ChapterText chapter={chapter} locale={locale}>
        {hasText(rest) && <PublicRichText document={rest} locale={locale} />}
      </ChapterText>
      <div className="grid gap-10">
        {hasText(quotes) && (
          <div className="text-primary text-pretty text-[clamp(1.5rem,1.1rem+1.6vw,2.5rem)] leading-[1.2] tracking-tight min-[1000px]:pt-2">
            <PublicRichText document={quotes} locale={locale} />
          </div>
        )}
        {hasScreen(chapter) && (
          <ProductScreen
            screen={chapter}
            frame="panel"
            sizes="(min-width: 1000px) 48vw, 100vw"
            className="w-full"
          />
        )}
        {parts.map((part) => (
          <PartText key={part.sys.id} part={part} locale={locale} />
        ))}
      </div>
    </div>
  );
}
