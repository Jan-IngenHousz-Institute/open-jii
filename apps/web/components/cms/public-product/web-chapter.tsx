import { useEffect, useRef, useState } from "react";

import { cn } from "@repo/ui/lib/utils";

import { hasScreen, ProductScreen } from "../public-home/product-screen";
import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";
import styles from "./web-chapter.module.css";

/** Which step's text is at the middle of the window. Null before scripts run. */
function useStepInView(count: number) {
  const steps = useRef<(HTMLElement | null)[]>([]);
  const [current, setCurrent] = useState<number | null>(null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const shown = steps.current.slice(0, count);
    // The last step that has reached the middle, which is also right after a jump over several.
    const update = () => {
      const middle = window.innerHeight / 2;
      const reached = shown.findLastIndex(
        (step) => step !== null && step.getBoundingClientRect().top <= middle,
      );
      setCurrent(Math.max(reached, 0));
    };
    update();
    const observer = new IntersectionObserver(update, { rootMargin: "-50% 0px -50% 0px" });
    shown.forEach((step) => step && observer.observe(step));
    return () => observer.disconnect();
  }, [count]);

  return [steps, current] as const;
}

/**
 * The browser window stays in place, large and past the page's right edge, while the texts scroll
 * by: each one changes what the window shows, in the order in which a group would do it. On a
 * narrow screen, and without scripts, every text has its own picture.
 */
export function WebChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);
  const [steps, current] = useStepInView(parts.length);

  return (
    <div className="overflow-x-clip">
      <div className="public-wrap">
        <ChapterText chapter={chapter} locale={locale} className="max-w-[46rem]" />
        <ol className={cn(styles.steps, current !== null && styles.staged)}>
          {parts.map((part, index) => (
            <li key={part.sys.id} className={cn(styles.step, index === current && styles.current)}>
              <div
                ref={(node) => {
                  steps.current[index] = node;
                }}
                className={styles.text}
              >
                <PartText
                  part={part}
                  locale={locale}
                  className="gap-3 text-lg leading-[1.5] [&_h3]:text-[1.75rem] [&_h3]:leading-[1.1]"
                />
              </div>
              {hasScreen(part) && (
                <ProductScreen
                  screen={part}
                  frame="window"
                  sizes="(min-width: 1000px) 72vw, 100vw"
                  className={styles.screen}
                />
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
