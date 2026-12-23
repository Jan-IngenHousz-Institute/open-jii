"use client";

import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";

import { ButtonLink, unlessProductIsMissing } from "./button-link";
import { PublicRichText } from "./public-rich-text";
import { present } from "./types";
import type { PublicHomeProduct } from "./types";

/** What readings come in with and how they get out again, a line for each. */
export function WorksWith({
  worksWith,
  locale,
  hasProductPage,
}: {
  worksWith: PublicHomeProduct["worksWith"];
  locale: string;
  hasProductPage: boolean;
}) {
  const title = fillPlaceholders(worksWith?.title, locale);
  const parts = present(worksWith?.partsCollection).filter((part) => part.title?.trim());
  if (!worksWith || !title || parts.length === 0) return null;

  return (
    <section className="py-[calc(var(--public-band)*0.7)]">
      <div className="public-wrap">
        <div className="mb-8 flex flex-wrap items-baseline justify-between gap-x-12 gap-y-3">
          <h2>{title}</h2>
          <p className="empty:hidden">
            <ButtonLink
              button={unlessProductIsMissing(worksWith.link, locale, hasProductPage)}
              locale={locale}
            />
          </p>
        </div>
        <ul>
          {parts.map((part) => (
            <li
              key={part.sys.id}
              className="border-border grid gap-x-7 gap-y-1 border-t py-4 min-[700px]:grid-cols-[minmax(0,3fr)_minmax(0,9fr)]"
            >
              <h3 className="text-[1em] leading-[inherit]">{part.title}</h3>
              <div className="[&_p]:max-w-none">
                {part.text && <PublicRichText document={part.text.json} locale={locale} />}
                <p className="empty:hidden">
                  <ButtonLink
                    button={unlessProductIsMissing(part.link, locale, hasProductPage)}
                    locale={locale}
                  />
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
