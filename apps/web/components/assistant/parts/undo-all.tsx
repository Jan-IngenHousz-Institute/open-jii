import { CHANGE_OUTCOMES } from "@/hooks/assistant/change-outcome";
import { assistantChangeQuery } from "@/hooks/assistant/useAssistantChange/useAssistantChange";
import { useUndoAnswer } from "@/hooks/assistant/useUndoAnswer/useUndoAnswer";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import * as React from "react";

import type { AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { useAssistant } from "../assistant-context";

/** One button for all changes of an answer, and what became of each. */
export function UndoAll({ turn }: { turn: AssistantTurn }) {
  const assistant = useAssistant();
  const changeIds = turn.answer.flatMap((part) => (part.type === "change" ? [part.changeId] : []));
  if (!assistant?.threadId || changeIds.length < 2) return null;
  const { threadId, userId } = assistant;
  return <UndoChanges {...{ threadId, userId, changeIds }} turnId={turn.id} />;
}

interface UndoChangesProps {
  threadId: string;
  turnId: string;
  changeIds: string[];
  userId: string;
}

function UndoChanges({ threadId, turnId, changeIds, userId }: UndoChangesProps) {
  const { t } = useTranslation("assistant");
  const result = React.useRef<HTMLDivElement>(null);
  const undo = useUndoAnswer(threadId, turnId, userId);
  const queryClient = useQueryClient();
  // The cards read them.
  const changes = useQueries({
    queries: changeIds.map((changeId) => ({
      ...assistantChangeQuery(queryClient, threadId, changeId, userId),
      enabled: false,
    })),
  }).flatMap(({ data }) => data ?? []);

  // One that a later change of this answer stands in the way of is undone after that change.
  const undoable = changes.filter(
    ({ undo: way }) => way === "available" || way === "changed_since",
  );
  const isOffered = undoable.length > 1 && undoable.some(({ undo: way }) => way === "available");
  // What happened to a change since then counts for more than what this undo answered.
  const staying = (undo.data ?? []).filter(
    ({ change: { id, state, undo: way }, refusal }) =>
      refusal && changes.some((now) => now.id === id && now.state === state && now.undo === way),
  );
  const areAllUndone =
    undo.data !== undefined && changes.every(({ state }) => CHANGE_OUTCOMES[state] !== "made");
  if (!isOffered && !undo.data) return null;

  const undoAll = () => {
    // The button goes away with the last undo.
    result.current?.focus();
    undo.mutate();
  };

  return (
    <div
      ref={result}
      role="group"
      aria-label={t("change.undoAll")}
      tabIndex={-1}
      className="flex flex-col items-start gap-2 text-sm outline-none"
    >
      <div role="status">
        {staying.length > 0 && <p>{t("change.someStay")}</p>}
        {areAllUndone && <p>{t("change.allUndone")}</p>}
      </div>
      {staying.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-4">
          {staying.map(({ change, refusal }) => (
            <li key={change.id} className="wrap-anywhere">
              <span className="font-medium">{change.item?.title ?? change.description}</span>
              {": "}
              {t(`change.stays.${refusal}`, t("change.stays.cannot_undo"))}
            </li>
          ))}
        </ul>
      )}
      {isOffered && (
        <Button variant="outline" size="sm" disabled={undo.isSending} onClick={undoAll}>
          <Undo2 aria-hidden />
          {t("change.undoAll")}
        </Button>
      )}
      {undo.isError && (
        <p role="alert" className="text-destructive">
          {t("change.notUndone")}
        </p>
      )}
    </div>
  );
}
