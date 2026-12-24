import { cn } from "@repo/ui/lib/utils";

import { hasScreen, ProductScreen } from "../public-home/product-screen";
import { hasImage, PublicPhoto } from "../public-home/public-photo";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";

/** The part with this anchor says how it stands with the iPhone. It is no step of a measurement. */
const IPHONE = "iphone";

/**
 * One measurement in the field: a photo that runs off the left edge, and the app's screens in the
 * order of the work, standing on its lower edge. On a phone the screens are a row to swipe. The
 * caption below them says what all the screens show, such as example data.
 */
export function PhoneChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);
  const iphone = parts.find(({ anchor }) => anchor === IPHONE);
  const steps = parts.filter((part) => part !== iphone);
  const hasPhoto = hasImage(chapter.image);

  return (
    <div className="overflow-x-clip">
      <div className="public-wrap grid items-center gap-x-[clamp(40px,6vw,96px)] gap-y-9 min-[1000px]:grid-cols-[7fr_5fr] min-[1000px]:items-end">
        {hasPhoto && (
          <div className="ml-[calc(-1*var(--public-gutter)-max(0px,(100vw-1440px)/2))] aspect-[4/3] overflow-hidden rounded-r-2xl max-[999px]:mr-[calc(var(--public-gutter)*1.5)] min-[1000px]:aspect-[3/2]">
            <PublicPhoto
              image={chapter.image}
              alt={chapter.imageAlt}
              focus={chapter.imageFocus}
              sizes="(min-width: 1000px) 62vw, 100vw"
            />
          </div>
        )}
        <div
          className={cn(
            "grid gap-8",
            hasPhoto ? "min-[1000px]:pb-36" : "max-w-[46rem] min-[1000px]:col-span-2",
          )}
        >
          <ChapterText chapter={chapter} locale={locale} />
          {iphone && <PartText part={iphone} locale={locale} />}
        </div>
      </div>
      {steps.length > 0 && (
        <ol
          className={cn(
            "public-wrap max-[999px]:flex max-[999px]:snap-x max-[999px]:scroll-px-[var(--public-gutter)] max-[999px]:gap-5 max-[999px]:overflow-x-auto max-[999px]:pb-6 max-[999px]:pt-10 min-[1000px]:grid min-[1000px]:auto-cols-fr min-[1000px]:grid-flow-col min-[1000px]:gap-x-[clamp(28px,4vw,64px)]",
            hasPhoto ? "min-[1000px]:-mt-28" : "min-[1000px]:mt-14",
          )}
        >
          {steps.map((part) => (
            <li
              key={part.sys.id}
              className="relative grid shrink-0 snap-start content-start gap-6 max-[999px]:w-[min(66vw,17rem)] min-[1000px]:even:mt-20"
            >
              {hasScreen(part) && (
                <ProductScreen
                  screen={part}
                  frame="phone"
                  sizes="(min-width: 1000px) 21vw, 66vw"
                  className="w-full max-w-[17rem]"
                />
              )}
              <PartText part={part} locale={locale} />
            </li>
          ))}
        </ol>
      )}
      {steps.length > 0 && chapter.caption?.trim() && (
        <p className="public-wrap text-muted-foreground mt-6 text-base">{chapter.caption}</p>
      )}
    </div>
  );
}
