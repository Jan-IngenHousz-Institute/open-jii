"use client";

import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";

import { cn } from "@repo/ui/lib/utils";

import { ButtonLink } from "./button-link";
import { hasText, PublicRichText, splitQuotes } from "./public-rich-text";
import type { PublicFeature } from "./types";

/** What to ask an assistant. A quote in the text is set large; without one the text stands alone. */
export function AssistantTeaser({
  teaser,
  locale,
}: {
  teaser: PublicFeature | null;
  locale: string;
}) {
  const title = fillPlaceholders(teaser?.title, locale);
  if (!teaser || !title) return null;

  const { quotes, rest } = teaser.text
    ? splitQuotes(teaser.text.json)
    : { quotes: undefined, rest: undefined };
  const hasQuote = hasText(quotes);

  return (
    <section className="py-[calc(var(--public-band)*0.7)]">
      <div
        className={cn(
          "public-wrap grid gap-x-[clamp(32px,4.5vw,72px)] gap-y-8",
          hasQuote && "min-[1000px]:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]",
        )}
      >
        <h2 className={cn(hasQuote && "text-[1.75rem] min-[1000px]:pt-2")}>{title}</h2>
        {hasQuote && (
          <div className="text-primary max-w-[22em] text-pretty text-[clamp(1.75rem,1.1rem+2.6vw,3.25rem)] font-semibold leading-[1.14] tracking-tight">
            <PublicRichText document={quotes} locale={locale} />
          </div>
        )}
        <div
          className={cn("grid content-start gap-[18px]", hasQuote && "min-[1000px]:col-start-2")}
        >
          {hasText(rest) && <PublicRichText document={rest} locale={locale} />}
          <p className="empty:hidden">
            <ButtonLink button={teaser.link} locale={locale} />
          </p>
        </div>
      </div>
    </section>
  );
}
