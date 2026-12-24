import { cn } from "@repo/ui/lib/utils";

import { hasScreen, ProductScreen } from "../public-home/product-screen";
import { hasImage, PublicPhoto } from "../public-home/public-photo";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";
import styles from "./sensors-chapter.module.css";

/**
 * A photo from edge to edge that comes out of the page and runs back into it, with the text on its
 * dark upper part. On a light page the text stands on the page and the photo below it, framed. The
 * first screen overlaps its foot and runs off the left edge. A second one is
 * drawn small beside it, below its own text, and what follows moves under the first.
 */
export function SensorsChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);
  const [screen, smallScreen] = parts.filter(hasScreen);
  const besideCount = smallScreen ? parts.indexOf(smallScreen) + 1 : parts.length;
  const hasPhoto = hasImage(chapter.image);

  return (
    <div className="overflow-x-clip">
      {hasPhoto ? (
        <div className={styles.scene}>
          <div className={styles.photo}>
            <PublicPhoto
              image={chapter.image}
              alt={chapter.imageAlt}
              focus={chapter.imageFocus}
              sizes="(max-width: 700px) 200vw, 100vw"
            />
            <div className={styles.shade} />
            <div aria-hidden="true" className={cn("public-dissolve", styles.upperEdge)} />
            <div aria-hidden="true" className={cn("public-dissolve", styles.lowerEdge)} />
          </div>
          <div className="public-wrap">
            <ChapterText
              chapter={chapter}
              locale={locale}
              className="dark:text-brand-chrome-foreground dark:[&_:focus-visible]:outline-brand-accent max-w-[36rem] dark:[&_a]:text-inherit"
            />
          </div>
        </div>
      ) : (
        <div className="public-wrap">
          <ChapterText chapter={chapter} locale={locale} className="max-w-[46rem]" />
        </div>
      )}
      <div
        className={cn(
          "public-wrap grid gap-x-[clamp(40px,6vw,96px)] gap-y-10",
          screen && "min-[1000px]:grid-cols-[8fr_4fr] min-[1000px]:grid-rows-[auto_1fr]",
        )}
      >
        {screen && (
          <ProductScreen
            screen={screen}
            frame="window"
            sizes="(min-width: 1000px) 68vw, 100vw"
            className={cn(
              "ml-[calc(-1*var(--public-gutter)-max(0px,(100vw-1440px)/2)-14px)] self-start",
              hasPhoto ? "-mt-20 min-[1000px]:-mt-52" : "mt-10",
            )}
          />
        )}
        <ul
          className={cn(
            "grid content-start gap-9",
            screen ? "min-[1000px]:row-span-2 min-[1000px]:pt-4" : "mt-10 min-[820px]:grid-cols-3",
          )}
        >
          {parts.slice(0, besideCount).map((part) => (
            <li key={part.sys.id} className="grid content-start gap-6">
              <PartText part={part} locale={locale} />
              {part === smallScreen && (
                <figure>
                  <ProductScreen
                    screen={part}
                    frame="panel"
                    sizes="(min-width: 1000px) 30vw, 100vw"
                    className="w-full max-w-[34rem]"
                  />
                  {part.caption?.trim() && (
                    <figcaption className="text-muted-foreground mt-3 text-base">
                      {part.caption}
                    </figcaption>
                  )}
                </figure>
              )}
            </li>
          ))}
        </ul>
        {besideCount < parts.length && (
          <ul className="grid content-start gap-9 min-[1000px]:max-w-[34rem]">
            {parts.slice(besideCount).map((part) => (
              <li key={part.sys.id}>
                <PartText part={part} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
