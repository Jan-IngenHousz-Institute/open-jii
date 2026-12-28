import { CircleStop, RotateCcw } from "lucide-react";

import { zAssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";

import { AssistantNotice } from "./assistant-notice";
import { AnswerPart } from "./parts/answer-part";
import { UsedMemories } from "./parts/memory-part";
import { AnswerSources } from "./parts/source-part";
import { Steps } from "./parts/step-part";
import { UndoAll } from "./parts/undo-all";

// A tab can be older than the server and get a reason it has no words for.
const zKnownReason = zAssistantTurn.shape.failureReason.catch(null);

export const failureKey = (reason: AssistantTurn["failureReason"]) =>
  zKnownReason.parse(reason) ?? "unknown";

interface AssistantAnswerProps {
  turn: AssistantTurn;
  /** Asks the question again. Left out where that cannot be done. */
  onRetry?: () => void;
}

export function AssistantAnswer({ turn, onRetry }: AssistantAnswerProps) {
  const { t } = useTranslation("assistant");
  const { answer, state } = turn;
  const isRunning = state === "running";
  const last = answer.at(-1);
  const hasText = answer.some(({ type }) => type === "text");
  // Its own line turns already, and stands at the end as long as there is no text.
  const isStepAtEnd = !hasText && last?.type === "step" && last.state === "started";
  const reason = failureKey(turn.failureReason);

  return (
    <div className="flex flex-col gap-3">
      <h3 className="sr-only">{t("answer.heading")}</h3>
      <AnswerSources answer={answer} isListed={!isRunning}>
        <Steps answer={answer} isRunning={isRunning} />
        {answer.map((part, index) => (
          <AnswerPart
            key={index}
            part={part}
            turnId={turn.id}
            isGrowing={isRunning && part === last}
          />
        ))}
        {!isRunning && <UndoAll turn={turn} />}
        {!isRunning && <UsedMemories answer={answer} />}
      </AnswerSources>
      {isRunning && last?.type !== "text" && !isStepAtEnd && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner className="size-3.5 motion-reduce:animate-none" aria-hidden />
          {t("answer.working")}
        </p>
      )}
      {state === "stopped" && (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <CircleStop className="size-3.5" aria-hidden />
          {t("answer.stopped")}
        </p>
      )}
      {state === "failed" && (
        <AssistantNotice
          title={t(`failed.${reason}.title`)}
          action={
            onRetry &&
            turn.canRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RotateCcw aria-hidden />
                {t("failed.retry")}
              </Button>
            )
          }
        >
          {t(`failed.${reason}.body`)}
          {!hasText && ` ${t("failed.notCounted")}`}
        </AssistantNotice>
      )}
    </div>
  );
}
