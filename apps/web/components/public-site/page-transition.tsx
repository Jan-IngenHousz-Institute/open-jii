"use client";

import type { PlotId } from "@/lib/public-plots/plot-data";
import { usePathname } from "next/navigation";
import { ViewTransition } from "react";
import type { ReactNode } from "react";

import "@repo/ui/styles/fade-theme.css";

import "./page-transition.css";
import { usePressEndsTransition } from "./use-press-ends-transition";

/** The part of a public page that changes with the address, which is all of it but the header. */
export function PublicBody({ children }: { children: ReactNode }) {
  usePressEndsTransition();
  return (
    // A layout stays while the page in it changes. The key makes that change an exit and an entry.
    <ViewTransition key={usePathname()} enter="public-body" exit="public-body" default="none">
      {children}
    </ViewTransition>
  );
}

/** The line under the current page in the header, which slides to the next one. */
export function CurrentPageMark() {
  return (
    <ViewTransition name="public-mark" share="public-mark" default="none">
      <span aria-hidden className="bg-(--header-mark) absolute inset-x-0 -bottom-0.5 h-0.5" />
    </ViewTransition>
  );
}

/** What a picture or plot is called on every page that shows it. */
export const openingName = {
  picture: (entryId: string) => `public-picture-${entryId}`,
  plot: (plot: PlotId) => `public-plot-${plot}`,
};

interface OpensIntoPageProps {
  /** One of `openingName`. The browser drops the whole transition if a page holds a name twice. */
  name: string;
  children: ReactNode;
}

/** A picture or a plot that grows into the same one on the page it leads to, and back. */
export function OpensIntoPage({ name, children }: OpensIntoPageProps) {
  return (
    <ViewTransition name={name} share="public-open" default="none">
      {children}
    </ViewTransition>
  );
}
