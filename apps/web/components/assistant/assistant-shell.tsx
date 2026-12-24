"use client";

import { X } from "lucide-react";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { useIsMobile } from "@repo/ui/hooks/use-mobile";

import type { Assistant } from "./assistant-context";

/** The part of the window the on-screen keyboard leaves free. It covers a fixed sheet otherwise. */
function useVisibleArea(isActive: boolean): React.CSSProperties | undefined {
  const [area, setArea] = React.useState<React.CSSProperties>();
  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!isActive || !viewport) return;
    const measure = () =>
      setArea({
        height: Math.round(viewport.height * 0.9),
        bottom: Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)),
      });
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [isActive]);
  return area;
}

interface AssistantShellProps {
  assistant: Assistant;
  /** Stands in the top row, before the close button. */
  header?: React.ReactNode;
  children: React.ReactNode;
}

/** The panel's frame: a sheet over the page on a phone, a column beside the page from there on. */
export function AssistantShell({ assistant, header, children }: AssistantShellProps) {
  const { isOpen, close, buttonRef } = assistant;
  const { t } = useTranslation("assistant");
  const isPhone = useIsMobile();
  const visibleArea = useVisibleArea(isPhone && isOpen);

  const content = (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b pl-4 pr-2">
        {header ?? <h2 className="flex-1 text-sm font-medium">{t("title")}</h2>}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("close")}
          title={t("close")}
          onClick={close}
        >
          <X aria-hidden />
        </Button>
      </header>
      {children}
    </>
  );

  if (isPhone) {
    return (
      <Sheet open={isOpen} onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="bottom"
          data-assistant-panel=""
          aria-describedby={undefined}
          // Its own has no translation and is too small for a finger.
          showCloseButton={false}
          className="ph-no-capture h-[90dvh] gap-0 overflow-hidden rounded-t-xl p-0 outline-none"
          style={visibleArea}
          onOpenAutoFocus={(event) => {
            // The question box would bring up the keyboard over the chat.
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            buttonRef.current?.focus();
          }}
          onClick={(event) => {
            if ((event.target as Element).closest("a")) close();
          }}
        >
          {/* The sheet's name. The one heading is in the header. */}
          <SheetTitle asChild className="sr-only">
            <span>{t("title")}</span>
          </SheetTitle>
          {content}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      data-assistant-panel=""
      aria-label={t("title")}
      hidden={!isOpen}
      className="ph-no-capture bg-background max-w-120 xl:w-98 fixed bottom-[var(--cookie-banner-height,0px)] right-0 top-[var(--banner-offset,0px)] z-40 flex w-full flex-col overflow-hidden border-l shadow-lg xl:sticky xl:bottom-auto xl:top-[calc(var(--banner-offset,0px)+0.5rem)] xl:z-10 xl:my-2 xl:mr-2 xl:h-[calc(100svh-var(--banner-offset,0px)-var(--cookie-banner-height,0px)-1rem)] xl:shrink-0 xl:rounded-xl xl:shadow-sm"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        close();
      }}
    >
      {content}
    </aside>
  );
}
