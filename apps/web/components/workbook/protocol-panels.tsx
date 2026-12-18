"use client";

import { PanelRight } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";

import { useBlockView } from "./block-layout";
import { LayoutScope, useLayoutFlag } from "./layout-preferences";
import { ResizeHandle } from "./resize-handle";

export function useInspectorVisibility(issueCount = 0) {
  const scope = useContext(LayoutScope);
  const { t } = useTranslation("workbook");
  const [hidden, toggleHidden] = useLayoutFlag(scope, "inspector-hidden");
  const toggle = (
    <Button
      type="button"
      variant="outline"
      className="h-7 gap-1 px-2 text-xs"
      aria-pressed={!hidden}
      aria-label={
        hidden && issueCount > 0
          ? t("layout.inspector") + " · " + issueCount
          : t("layout.inspector")
      }
      title={t("layout.inspector")}
      onClick={toggleHidden}
    >
      <PanelRight className="size-3.5" />
      <span className="hidden lg:inline">{t("layout.inspector")}</span>
      {hidden && issueCount > 0 && (
        <span className="text-status-stale-foreground font-medium">{issueCount}</span>
      )}
    </Button>
  );
  return { hidden, toggle };
}

export function ProtocolPanels({
  children,
  checks,
  timeline,
  hidden,
}: {
  children: ReactNode;
  checks: ReactNode;
  timeline: ReactNode;
  hidden: boolean;
}) {
  const { t } = useTranslation("workbook");
  const view = useBlockView();
  const focused = view === "source" || view === "both";
  const height =
    view === "both"
      ? "max(120px, 100cqh - 88px)"
      : focused
        ? "max(200px, 100dvh - 116px)"
        : "var(--editor-height, 500px)";
  return (
    <div className="@container">
      <div className="@2xl:flex-row @2xl:flex-wrap flex min-w-0 flex-col">
        <div className="@2xl:flex-1 min-w-0" style={{ height }}>
          {children}
        </div>
        {!focused && (
          <ResizeHandle
            label={t("layout.editorHeight")}
            variable="--editor-height"
            min={120}
            max={1600}
            className="@2xl:order-last @2xl:w-full"
          />
        )}
        {!hidden && (
          <>
            <ResizeHandle
              label={t("layout.codeInspector")}
              variable="--inspector-width"
              axis="x"
              side="after"
              min={240}
              max={820}
              className="@2xl:flex hidden"
            />
            <div
              className="@2xl:w-[min(55%,var(--inspector-width,clamp(260px,32%,420px)))] @2xl:h-(--pane-height) flex min-w-0 shrink-0 flex-col"
              style={{ "--pane-height": height } as React.CSSProperties}
            >
              <div
                className={cn(
                  "min-h-0 overflow-y-auto rounded-md border [--check-limit:none]",
                  timeline
                    ? "@2xl:max-h-[65%] h-[var(--checks-height,136px)] shrink-0"
                    : "@2xl:max-h-full max-h-56",
                )}
              >
                {checks}
              </div>
              {timeline && (
                <>
                  <ResizeHandle
                    label={t("layout.validation")}
                    variable="--checks-height"
                    min={56}
                    max={850}
                  />
                  <div className="@max-2xl:h-[var(--timeline-height,340px)] @2xl:flex-1 min-h-0 overflow-y-auto">
                    {timeline}
                  </div>
                  <ResizeHandle
                    label={t("layout.timeline")}
                    variable="--timeline-height"
                    min={120}
                    max={960}
                    className="@2xl:hidden"
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
