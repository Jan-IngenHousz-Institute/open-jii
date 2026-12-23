"use client";

import { useEffect, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import type { ReadingSection } from "./read-document";

/** The section being read: the last one whose heading passed the upper third of the screen. */
function useCurrentSection(sections: ReadingSection[]) {
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const headings = sections.flatMap(({ id }) => document.getElementById(id) ?? []);
    const read = () => {
      const line = window.innerHeight / 3;
      const passed = headings.filter((heading) => heading.getBoundingClientRect().top <= line);
      setCurrent(passed.at(-1)?.id ?? null);
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [sections]);

  return current;
}

function SectionLinks({
  sections,
  current,
}: {
  sections: ReadingSection[];
  current?: string | null;
}) {
  return (
    <ul className="grid text-[0.95rem] leading-[1.35]">
      {sections.map(({ id, title }) => (
        <li key={id}>
          <a
            href={`#${id}`}
            aria-current={id === current ? "location" : undefined}
            className={cn(
              "block py-1.5 no-underline hover:underline",
              id === current
                ? "text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {title}
          </a>
        </li>
      ))}
    </ul>
  );
}

interface SectionListProps {
  sections: ReadingSection[];
  /** A policy is looked things up in, so a phone gets the list too, folded above the text. */
  onPhones?: boolean;
}

/** The sections of a long page, beside the text on a wide screen. */
export function SectionList({ sections, onPhones = false }: SectionListProps) {
  const { t } = useTranslation("publicSite");
  const current = useCurrentSection(sections);
  if (sections.length < 2) return null;
  const label = t("reading.sections");

  return (
    <>
      <nav
        aria-label={label}
        className="sticky top-8 hidden max-h-[calc(100svh-4rem)] overflow-y-auto min-[1000px]:block"
      >
        <SectionLinks sections={sections} current={current} />
      </nav>
      {onPhones && (
        <nav aria-label={label} className="min-[1000px]:hidden">
          <details className="border-border bg-card rounded-lg border">
            <summary className="cursor-pointer px-4 py-3 font-semibold">{label}</summary>
            <div className="px-4 pb-3">
              <SectionLinks sections={sections} />
            </div>
          </details>
        </nav>
      )}
    </>
  );
}
