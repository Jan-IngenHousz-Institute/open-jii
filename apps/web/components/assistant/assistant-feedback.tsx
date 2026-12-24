import { ASSISTANT_IMPROVEMENT_MAX_LENGTH } from "@repo/api/domains/assistant/assistant.schema";
import type { RecordAssistantFeedbackInput } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

import { AssistantNotice } from "./assistant-notice";

interface AssistantFeedbackProps {
  /** The title of the chat the question is about. */
  chat: string;
  /** What was missing, as typed so far. Undefined until the researcher says No. */
  improvement: string | undefined;
  onImprovementChange: (improvement: string) => void;
  onAnswer: (answer: Omit<RecordAssistantFeedbackInput, "id">) => void;
}

/** Asks once whether the last chat was helpful, and after a No what was missing. */
export function AssistantFeedback({
  chat,
  improvement,
  onImprovementChange,
  onAnswer,
}: AssistantFeedbackProps) {
  const { t } = useTranslation("assistant");

  if (improvement !== undefined) {
    return (
      <AssistantNotice title={t("feedback.missing")}>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onAnswer({ answer: "no", improvement: improvement.trim() || undefined });
          }}
        >
          <Input
            autoFocus
            autoComplete="off"
            aria-label={t("feedback.missing")}
            className="bg-background"
            maxLength={ASSISTANT_IMPROVEMENT_MAX_LENGTH}
            value={improvement}
            onChange={(event) => onImprovementChange(event.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" variant="outline" size="sm" disabled={!improvement.trim()}>
              {t("feedback.send")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onAnswer({ answer: "no" })}
            >
              {t("feedback.skip")}
            </Button>
          </div>
        </form>
      </AssistantNotice>
    );
  }

  return (
    <AssistantNotice
      title={t("feedback.question")}
      action={
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => onAnswer({ answer: "yes" })}>
            {t("feedback.yes")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onImprovementChange("")}>
            {t("feedback.no")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onAnswer({ answer: "dismissed" })}>
            {t("feedback.skip")}
          </Button>
        </div>
      }
    >
      <span className="text-muted-foreground wrap-anywhere">{chat}</span>
    </AssistantNotice>
  );
}
