"use client";

import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { PLOT_FRAGMENT } from "@/lib/public-plots/plot-data";
import type { PlotId } from "@/lib/public-plots/plot-data";
import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

import { ButtonLink } from "./button-link";
import { hasScreen, ProductScreen } from "./product-screen";
import styles from "./product-walk.module.css";
import { hasImage, PublicPhoto } from "./public-photo";
import { PublicRichText } from "./public-rich-text";
import { present } from "./types";
import type { ProductFeature, PublicFeature } from "./types";

type Step = PublicFeature &
  Partial<ProductFeature> & { partsCollection?: { items: (ProductFeature | null)[] } | null };

/** There is no Plots page while no plot is published, and so no link to it. */
function stepLink({ link, plot }: Step, availablePlots: readonly PlotId[]) {
  if (!link?.url?.endsWith("/plots")) return link;
  if (availablePlots.length === 0) return null;
  const shown = availablePlots.find((id) => id === plot);
  return shown ? { ...link, url: `${link.url}#${PLOT_FRAGMENT[shown]}` } : link;
}

const screenOf = (step: Step): ProductFeature => ({
  ...step,
  __typename: "ComponentFeature",
  anchor: step.anchor ?? null,
  imageDark: step.imageDark ?? null,
  imageNarrow: step.imageNarrow ?? null,
  imageNarrowDark: step.imageNarrowDark ?? null,
});

const PICTURE = "(min-width: 1000px) min(53vw, 760px), 100vw";

function Photo({ screen, sizes }: { screen: ProductFeature; sizes: string }) {
  return (
    <figure className={styles.photo}>
      <PublicPhoto
        image={screen.image}
        alt={screen.imageAlt}
        focus={screen.imageFocus}
        sizes={sizes}
      />
    </figure>
  );
}

/**
 * What a step shows. The place in the walk decides, and all pictures are about the same size. A side
 * of a screen fades only where the screen goes on, so a chart has to stand in the third step.
 */
const LAYOUTS: {
  className: string;
  pictures: (screen: ProductFeature, part: ProductFeature | undefined) => ReactNode;
}[] = [
  {
    // The upper part of a page that goes on below.
    className: styles.textFirst,
    pictures: (screen) => (
      <ProductScreen
        screen={screen}
        frame="panel"
        isBesideText
        sizes={PICTURE}
        className={styles.goesOnBelow}
      />
    ),
  },
  {
    // The field and, beside it, what the phone shows there.
    className: styles.textLast,
    pictures: (screen, part) => (
      <>
        <Photo screen={screen} sizes="(min-width: 1000px) 38vw, 64vw" />
        <ProductScreen
          screen={part}
          frame="phone"
          sizes="(min-width: 1000px) 17vw, 34vw"
          className={styles.phone}
        />
      </>
    ),
  },
  {
    // The whole width: a sensor on its plant, and what it sent.
    className: styles.textBelow,
    pictures: (screen, part) => (
      <>
        <Photo screen={screen} sizes="(min-width: 1000px) 40vw, 100vw" />
        <ProductScreen
          screen={part}
          frame="panel"
          isBesideText
          sizes={PICTURE}
          className={styles.chart}
        />
        {hasScreen(part) && part?.caption && (
          <p className={cn("text-muted-foreground", styles.caption)}>{part.caption}</p>
        )}
      </>
    ),
  },
  {
    // A table with more columns and more rows than it shows.
    className: styles.textLast,
    pictures: (screen) => (
      <ProductScreen
        screen={screen}
        frame="panel"
        isBesideText
        sizes={PICTURE}
        className={styles.goesOnAround}
      />
    ),
  },
  {
    className: styles.textFirst,
    pictures: (screen) => (
      <ProductScreen screen={screen} frame="panel" isBesideText sizes={PICTURE} />
    ),
  },
];

interface ProductWalkProps {
  steps: { items: (Step | null)[] } | null | undefined;
  locale: string;
  availablePlots?: readonly PlotId[];
}

/** One season with openJII, from the workbook to the shared table. */
export function ProductWalk({ steps, locale, availablePlots = [] }: ProductWalkProps) {
  const shown = present(steps)
    .map((step) => ({
      step,
      anchor: step.anchor?.trim() ?? "",
      title: fillPlaceholders(step.title, locale),
    }))
    .filter(({ title }) => title);
  if (shown.length === 0) return null;
  // The opening's small link and other pages lead to #measure, and the walk starts there if no step has it.
  const hasMeasure = shown.some(({ anchor }) => anchor === "measure");

  return (
    <section id={hasMeasure ? undefined : "measure"} className={styles.walk}>
      {shown.map(({ step, anchor, title }, index) => {
        const layout = LAYOUTS[index % LAYOUTS.length];
        const hasPicture = hasImage(step.image);
        return (
          <div
            key={step.sys.id}
            id={anchor || undefined}
            className={cn("public-wrap", styles.step, hasPicture && layout.className)}
          >
            {hasPicture && (
              <div className={styles.pictures}>
                {layout.pictures(screenOf(step), present(step.partsCollection).find(hasScreen))}
              </div>
            )}
            <div className={styles.text}>
              <h2>{title}</h2>
              {step.text && <PublicRichText document={step.text.json} locale={locale} />}
              <p className="empty:hidden">
                <ButtonLink button={stepLink(step, availablePlots)} locale={locale} />
              </p>
            </div>
          </div>
        );
      })}
    </section>
  );
}
