"use client";

import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

import { cn } from "../../lib/utils";
import "../../styles/public-phone-menu.css";
import { Barley } from "./barley";

/** From this width on, the header shows its links in a row and hides the menu. */
const WIDE = "(min-width: 1000px)";

interface PhoneMenuProps {
  labels: { menu: string; close: string };
  /** What the open menu covers, as a selector. */
  covers: string;
  className?: string;
  children: ReactNode;
}

/**
 * The menu of a narrow header, over the whole screen. A `details` element, so that it opens by touch
 * and keyboard before the scripts run and without them. They add what it lacks: Escape, closing
 * after a link, and a focus that stays with what is on the screen.
 */
export function PhoneMenu({ labels, covers, className, children }: PhoneMenuProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  const button = useRef<HTMLElement>(null);

  useEffect(() => {
    const details = menu.current;
    const header = details?.closest("header");
    if (!details || !header) return;

    const cover = (isCovered: boolean) =>
      document.querySelectorAll(covers).forEach((part) => part.toggleAttribute("inert", isCovered));
    const followOpen = () => cover(details.open);
    const wide = window.matchMedia(WIDE);
    const closeWhenWide = () => {
      if (wide.matches) details.open = false;
    };
    const closeAfterLink = ({ target }: MouseEvent) => {
      if (target instanceof Element && target.closest("a")) details.open = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // An open language list inside the menu takes the key first.
      if (event.defaultPrevented || !details.open) return;
      if (event.key === "Escape") {
        details.open = false;
        button.current?.focus();
      }
      if (event.key !== "Tab") return;
      const stops = [...header.querySelectorAll<HTMLElement>("a, button, summary")].filter((stop) =>
        stop.checkVisibility({ visibilityProperty: true }),
      );
      const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
      if (document.activeElement !== from) return;
      event.preventDefault();
      to?.focus();
    };

    // It can be open already, because it opens before the scripts run.
    closeWhenWide();
    followOpen();

    wide.addEventListener("change", closeWhenWide);
    details.addEventListener("toggle", followOpen);
    header.addEventListener("click", closeAfterLink);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      wide.removeEventListener("change", closeWhenWide);
      details.removeEventListener("toggle", followOpen);
      header.removeEventListener("click", closeAfterLink);
      document.removeEventListener("keydown", onKeyDown);
      cover(false);
    };
  }, [covers]);

  return (
    <details ref={menu} className={cn("public-menu", className)}>
      <summary
        ref={button}
        className="focus-visible:outline-(--header-mark) -mr-2 grid size-11 cursor-pointer list-none place-items-center rounded-sm focus-visible:outline-[3px] [&::-webkit-details-marker]:hidden"
      >
        <span className="sr-only [[open]>summary>&]:hidden">{labels.menu}</span>
        <span className="sr-only hidden [[open]>summary>&]:inline">{labels.close}</span>
        <span aria-hidden="true" className="public-menu-icon">
          <span />
          <span />
        </span>
      </summary>
      <div className="public-menu-panel">
        <Barley />
        <div className="relative row-start-2 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </details>
  );
}
