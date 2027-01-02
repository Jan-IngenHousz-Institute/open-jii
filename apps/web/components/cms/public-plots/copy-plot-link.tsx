"use client";

import { useState } from "react";

import { useTranslation } from "@repo/i18n";

/**
 * Copies the address of one plot. It is a link to that address, so it also works without scripts,
 * and where the browser refuses the clipboard the address ends up in the address bar.
 */
export function CopyPlotLink({ fragment }: { fragment: string }) {
  const { t } = useTranslation("publicSite");
  const [isCopied, setIsCopied] = useState(false);

  const copy = async (link: HTMLAnchorElement) => {
    try {
      await navigator.clipboard.writeText(link.href);
      setIsCopied(true);
    } catch {
      window.location.hash = fragment;
    }
  };

  return (
    <>
      <a
        href={`#${fragment}`}
        aria-describedby={fragment}
        onClick={(event) => {
          event.preventDefault();
          void copy(event.currentTarget);
        }}
      >
        {t("plots.copyLink")}
      </a>
      <span role="status" className="text-muted-foreground order-last">
        {isCopied && t("plots.copied")}
      </span>
    </>
  );
}
