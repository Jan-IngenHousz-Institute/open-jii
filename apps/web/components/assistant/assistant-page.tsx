import { SEARCH_RESULT_ICONS } from "@/components/command/search-result-icons";
import { usePlatformHeaderDetail } from "@/components/navigation/site-header/platform-header-context";
import { useExperimentDashboard } from "@/hooks/experiment/useExperimentDashboard/useExperimentDashboard";
import { File, X } from "lucide-react";
import { usePathname } from "next/navigation";
import * as React from "react";

import { zAssistantPage } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantPage } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";

const ITEM =
  /^\/[^/]+\/platform\/(?:experiments\/([^/]+)\/(?=dashboards\/))?(\w+)s(?:-archive)?\/([^/]+)/;

/** The item whose page is open, or null on every other page. */
function itemAt(pathname: string) {
  const [, experimentId, type, id] = ITEM.exec(pathname) ?? [];
  const page = zAssistantPage.safeParse({ type, id }).data;
  return page ? { page, experimentId } : null;
}

/** The page the next question is about, until the researcher leaves it out or opens another. */
export function useAssistantPage() {
  const id = itemAt(usePathname())?.page.id;
  const [choice, setChoice] = React.useState({ id, isLeftOut: false });
  if (choice.id !== id) setChoice({ id, isLeftOut: false });

  const page = itemAt(usePathname())?.page;
  return {
    page: choice.isLeftOut ? undefined : page,
    leaveOut: () => setChoice({ id, isLeftOut: true }),
  };
}

function DashboardName({ id, experimentId }: { id: string; experimentId: string }) {
  const { t } = useTranslation("assistant");
  return useExperimentDashboard(id, experimentId).data?.name ?? t("kinds.dashboard");
}

/** Names the page. One the researcher may not see has no name here, only its kind. */
function PageName({ page }: { page: AssistantPage }) {
  const { t } = useTranslation("assistant");
  const pathname = usePathname();
  const detail = usePlatformHeaderDetail();
  const experimentId = itemAt(pathname)?.experimentId;

  if (experimentId) return <DashboardName id={page.id} experimentId={experimentId} />;
  return detail && pathname.startsWith(detail.href) ? detail.label : t(`kinds.${page.type}`);
}

export function AssistantPageChip({
  page,
  onLeaveOut,
}: {
  page: AssistantPage;
  onLeaveOut: () => void;
}) {
  const { t } = useTranslation("assistant");
  const Icon = SEARCH_RESULT_ICONS[page.type] ?? File;
  return (
    <div className="bg-muted text-foreground flex h-6 max-w-full items-center gap-1.5 rounded-full pl-2 pr-0.5 text-xs font-normal">
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">
        <span className="sr-only">{t("page.about")} </span>
        <PageName page={page} />
      </span>
      <button
        type="button"
        className="hover:bg-accent focus-visible:ring-ring grid size-5 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2"
        aria-label={t("page.leaveOut")}
        title={t("page.leaveOut")}
        onClick={onLeaveOut}
      >
        <X className="size-3" aria-hidden />
      </button>
    </div>
  );
}
