"use client";

import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { useSidebar } from "@repo/ui/components/sidebar";
import { Spinner } from "@repo/ui/components/spinner";
import { useMediaQuery } from "@repo/ui/hooks/use-mobile";

import { AssistantBoundary } from "./assistant-boundary";
import { useAssistant } from "./assistant-context";
import type { Assistant } from "./assistant-context";
import { AssistantNotice } from "./assistant-notice";
import { AssistantShell } from "./assistant-shell";

const AssistantPanel = React.lazy(() =>
  import("./assistant-panel").then((module) => ({ default: module.AssistantPanel })),
);

function PanelLoading({ assistant }: { assistant: Assistant }) {
  const { t } = useTranslation("assistant");
  return (
    <AssistantShell assistant={assistant}>
      <div className="grid flex-1 place-items-center">
        <Spinner className="text-muted-foreground size-5" aria-label={t("loading")} />
      </div>
    </AssistantShell>
  );
}

function PanelFailed({ assistant }: { assistant: Assistant }) {
  const { t } = useTranslation("assistant");
  return (
    <AssistantShell assistant={assistant}>
      <div className="p-4">
        <AssistantNotice title={t("loadFailed.title")}>{t("loadFailed.body")}</AssistantNotice>
      </div>
    </AssistantShell>
  );
}

/** Loads the panel when it is first opened, then keeps it, so closing it loses nothing. */
export function AssistantDock() {
  const assistant = useAssistant();
  const { setAside } = useSidebar();
  const isTight = useMediaQuery("(min-width: 1280px) and (max-width: 1439px)");
  const [openedBy, setOpenedBy] = React.useState<string | null>(null);
  const isOpen = assistant?.isOpen ?? false;

  React.useEffect(() => {
    setAside(isOpen && isTight);
    return () => setAside(false);
  }, [isOpen, isTight, setAside]);

  if (assistant && isOpen && openedBy !== assistant.userId) setOpenedBy(assistant.userId);
  const isLoaded = assistant !== null && openedBy === assistant.userId;
  if (!isLoaded) return null;

  return (
    <AssistantBoundary key={assistant.userId} fallback={<PanelFailed assistant={assistant} />}>
      <React.Suspense fallback={<PanelLoading assistant={assistant} />}>
        <AssistantPanel assistant={assistant} />
      </React.Suspense>
    </AssistantBoundary>
  );
}
