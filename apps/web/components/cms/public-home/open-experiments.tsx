"use client";

import { readFeaturedExperiments } from "@/lib/featured-experiments";
import Link from "next/link";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import styles from "./open-experiments.module.css";
import { hasImage, PublicPhoto } from "./public-photo";
import { firstParagraph } from "./public-rich-text";
import type { PublicHomeProduct } from "./types";

const SHOWN = 3;

/** Up to three public experiments in one row. */
export function OpenExperiments({
  collection,
  locale,
}: {
  collection: PublicHomeProduct["featuredExperimentsCollection"];
  locale: string;
}) {
  const { t } = useTranslation("publicSite");
  const experiments = readFeaturedExperiments(collection, locale).slice(0, SHOWN);
  if (experiments.length === 0) return null;

  return (
    <section aria-labelledby="open-experiments" className="py-[calc(var(--public-band)*0.7)]">
      <div className="public-wrap">
        <div className="mb-8">
          <h2 id="open-experiments">{t("experiments.title")}</h2>
          <p className="mt-3">{t("plots.accountNeeded")}</p>
        </div>
        <div className={styles.experiments}>
          {experiments.map(({ entry, title, href }) => {
            const description = firstParagraph(entry.text?.json, locale);
            return (
              <article key={href} className={cn("group", styles.experiment)}>
                {hasImage(entry.image) && (
                  <div className={styles.photo}>
                    <PublicPhoto
                      image={entry.image}
                      alt={entry.imageAlt}
                      focus={entry.imageFocus}
                      sizes="(min-width: 800px) 30vw, 40vw"
                    />
                  </div>
                )}
                <h3>
                  {/* The link covers the photo and the text. */}
                  <Link
                    href={href}
                    prefetch={false}
                    className="after:absolute after:inset-0 after:rounded-xl group-hover:decoration-2"
                  >
                    {title}
                  </Link>
                </h3>
                {description && <p>{description}</p>}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
