import { useTranslation } from "@repo/i18n";
import { useInView } from "@repo/ui/hooks/use-in-view";
import { cn } from "@repo/ui/lib/utils";

import { hasScreen, ProductScreen } from "../public-home/product-screen";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";
import styles from "./data-chapter.module.css";

const EMBARGO = "embargo";

/**
 * How an embargo ends: a thin line while the experiment is private, and from its end date a thick
 * one that leaves the page, because a public experiment stays public.
 */
function Embargo({ caption }: { caption: string | null }) {
  const { t } = useTranslation("publicSite");
  const [ref, seen] = useInView<HTMLDivElement>({ threshold: 0.6 });

  return (
    <figure className="public-wrap">
      <div ref={ref} className={cn(styles.time, seen && styles.seen)}>
        <div aria-hidden="true" className={styles.line} />
        <p className={styles.private}>
          <strong>{t("product.private")}</strong>
          {t("product.privateFor")}
        </p>
        <p className={styles.public}>
          <strong>{t("product.public")}</strong>
          {t("product.publicFor")}
        </p>
      </div>
      {caption?.trim() && (
        <figcaption className="text-muted-foreground mt-3 text-base">{caption}</figcaption>
      )}
    </figure>
  );
}

/** Who sees the data and when, and what one can take along. */
export function DataChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);
  const embargo = parts.find(({ anchor }) => anchor === EMBARGO);
  const others = parts.filter((part) => part !== embargo);
  const shown = others.find(hasScreen);
  const texts = others.filter((part) => part !== shown);

  return (
    <div className="grid gap-[clamp(56px,7vw,104px)] overflow-x-clip">
      <div className="public-wrap grid gap-x-[clamp(40px,8vw,128px)] gap-y-10 min-[900px]:grid-cols-[7fr_5fr] min-[900px]:items-end">
        <ChapterText chapter={chapter} locale={locale} />
        {embargo && <PartText part={embargo} locale={locale} />}
      </div>
      {embargo && <Embargo caption={embargo.caption} />}
      {others.length > 0 && (
        <div className="public-wrap grid gap-x-[clamp(40px,8vw,128px)] gap-y-12 min-[900px]:grid-cols-[5fr_6fr]">
          <ul className="grid content-start gap-10 max-[899px]:order-last min-[900px]:pt-24">
            {texts.map((part) => (
              <li key={part.sys.id}>
                <PartText part={part} locale={locale} />
              </li>
            ))}
          </ul>
          {shown && (
            <div className="grid content-start gap-7">
              <ProductScreen
                screen={shown}
                frame="panel"
                sizes="(min-width: 900px) 46vw, 100vw"
                className="w-full"
              />
              <PartText part={shown} locale={locale} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
