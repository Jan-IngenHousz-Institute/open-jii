import { hasScreen, ProductScreen } from "../public-home/product-screen";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";

/** A chapter that has no layout of its own, such as one an editor adds. */
export function PlainChapter({ chapter, locale }: ChapterProps) {
  return (
    <div className="public-wrap grid gap-10">
      <ChapterText chapter={chapter} locale={locale} className="max-w-[46rem]" />
      {hasScreen(chapter) && (
        <ProductScreen
          screen={chapter}
          frame="panel"
          sizes="(min-width: 1440px) 1312px, 100vw"
          className="w-full"
        />
      )}
      <ul className="grid gap-x-12 gap-y-9 empty:hidden min-[820px]:grid-cols-2">
        {partsOf(chapter, locale).map((part) => (
          <li key={part.sys.id}>
            <PartText part={part} locale={locale} />
          </li>
        ))}
      </ul>
    </div>
  );
}
