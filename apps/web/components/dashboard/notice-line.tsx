"use client";

import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";

interface NoticeLineProps {
  children: ReactNode;
  onDismiss: () => void;
}

/** One line above the home's sections that stays until the reader closes it. */
export function NoticeLine({ children, onDismiss }: NoticeLineProps) {
  const { t } = useTranslation();

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-status-active-foreground/30 bg-status-active px-4 py-2 text-sm text-status-active-foreground">
      <p className="min-w-0">{children}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t("dashboard.dismiss")}
        className="text-base leading-none text-muted-foreground hover:text-foreground"
      >
        &times;
      </button>
    </div>
  );
}
