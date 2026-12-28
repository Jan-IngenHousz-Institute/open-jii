import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { refusalOf } from "@/hooks/assistant/refusal";
import { refusedLimit } from "@/hooks/assistant/useAskQuestion/useAskQuestion";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTime } from "@/util/date";
import { Search } from "lucide-react";

import type { AssistantStatus } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { AssistantNotice } from "./assistant-notice";

interface AssistantRefusalProps {
  status: AssistantStatus | undefined;
  /** Why the last question was not taken, or nothing can be read any more. */
  error: unknown;
  /** Whether the chat no longer exists. */
  isChatGone: boolean;
  onAskWithoutPage: () => void;
}

/** Why no question can be asked, or why the last one was not taken, and what helps. */
export function AssistantRefusal({
  status,
  error,
  isChatGone,
  onAskWithoutPage,
}: AssistantRefusalProps) {
  const { t } = useTranslation("assistant");
  const locale = useLocale();
  const known = status?.isPaused ? "paused" : status?.questionsLeft === 0 ? "limit" : null;
  const reason = known ?? (isChatGone ? "gone" : refusalOf(error));

  // The panel closes for a person who no longer has the assistant.
  if (!reason || reason === "unavailable") return null;
  const limit = status
    ? { limit: status.dailyQuestions, resetsAt: status.resetsAt }
    : refusedLimit(error);
  if (reason === "limit" && limit) {
    return (
      <AssistantNotice
        title={t("refused.limit.title", { count: limit.limit })}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT))}
          >
            <Search aria-hidden />
            {t("refused.limit.search")}
          </Button>
        }
      >
        {t("refused.limit.body", { time: formatDateTime(limit.resetsAt, locale) })}
      </AssistantNotice>
    );
  }
  return (
    <AssistantNotice
      title={t(`refused.${reason}.title`)}
      action={
        reason === "page" && (
          <Button variant="outline" size="sm" onClick={onAskWithoutPage}>
            {t("refused.page.askWithout")}
          </Button>
        )
      }
    >
      {t(`refused.${reason}.body`)}
    </AssistantNotice>
  );
}
