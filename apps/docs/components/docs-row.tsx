"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";
import { useNotebookLayout } from "fumadocs-ui/layouts/notebook";
import { PanelRight, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@repo/ui/lib/utils";

const SECTIONS = [
  { href: "/guide", label: "Guide" },
  { href: "/developers", label: "Developers" },
  { href: "/api", label: "API" },
];
const buttonClass =
  "hover:bg-(--docs-row-hover) grid size-11 shrink-0 place-items-center rounded-md [&_svg]:size-5";

interface DocsRowProps {
  /** The button that opens the list of pages, on a phone. */
  pages?: ReactNode;
  className?: string;
}

/** The docs' own links and search, below the header of the website. Only this row stays. */
export function DocsRow({ pages, className }: DocsRowProps) {
  const pathname = usePathname();
  const { setOpenSearch, hotKey } = useSearchContext();
  const row = useRef<HTMLElement>(null);
  const [isStuck, setIsStuck] = useState(false);

  // The row is cut by a line just below the top of the window only while it sticks there.
  useEffect(() => {
    if (!row.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsStuck(entry.intersectionRatio < 1),
      { rootMargin: "-1px 0px 0px 0px", threshold: 1 },
    );
    observer.observe(row.current);
    return () => observer.disconnect();
  }, []);

  return (
    <nav
      ref={row}
      aria-label="Documentation"
      data-stuck={isStuck || undefined}
      className={cn("docs-row", className)}
    >
      <div className="public-wrap flex h-full items-center">
        <ul className="flex gap-x-[clamp(14px,2.2vw,30px)]">
          {SECTIONS.map(({ href, label }) => {
            const isCurrent = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={isCurrent ? (pathname === href ? "page" : "true") : undefined}
                  className={cn(
                    "h-(--docs-row) flex items-center border-y-2 border-transparent",
                    "hover:border-b-(--docs-row-mark)",
                    isCurrent &&
                      "border-b-(--docs-row-mark) text-(--docs-row-current) font-semibold",
                  )}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          data-needs-scripts
          onClick={() => setOpenSearch(true)}
          className="border-(--docs-row-line) hover:bg-(--docs-row-hover) ml-auto hidden h-9 w-60 items-center gap-2 rounded-lg border px-3 text-left min-[640px]:flex"
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="flex-1">Search the docs</span>
          <span aria-hidden="true" className="flex gap-0.5 text-sm opacity-80">
            {hotKey.map(({ display }, index) => (
              <kbd key={index}>{display}</kbd>
            ))}
          </span>
        </button>
        <button
          type="button"
          data-needs-scripts
          aria-label="Search the docs"
          onClick={() => setOpenSearch(true)}
          className={cn(buttonClass, "-mr-2.5 ml-auto min-[640px]:hidden")}
        >
          <Search aria-hidden="true" />
        </button>
        {pages}
      </div>
    </nav>
  );
}

/** The same row above a page that has a list of pages beside it. */
export function DocsRowWithPages() {
  const { slots } = useNotebookLayout();
  const PagesButton = slots.sidebar.trigger;
  const { open, setOpen } = slots.sidebar.useSidebar();
  const button = useRef<HTMLButtonElement>(null);

  // The list of pages covers a phone, and Fumadocs closes it by touch alone.
  useEffect(() => {
    if (!open) return;
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("keydown", closeWithEscape);
    return () => document.removeEventListener("keydown", closeWithEscape);
  }, [open, setOpen]);

  return (
    <DocsRow
      className="layout:[--fd-header-height:var(--docs-row)]"
      pages={
        <PagesButton
          ref={button}
          data-needs-scripts
          aria-label="Pages"
          className={cn(buttonClass, "-mr-2.5 ml-2.5 min-[640px]:ml-3 md:hidden")}
        >
          <PanelRight aria-hidden="true" />
        </PagesButton>
      }
    />
  );
}
