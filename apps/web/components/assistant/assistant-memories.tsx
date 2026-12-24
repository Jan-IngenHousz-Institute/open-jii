import { isOutcomeUnknown } from "@/hooks/assistant/refusal";
import { useAssistantMemories } from "@/hooks/assistant/useAssistantMemories/useAssistantMemories";
import { useDeleteAllMemories } from "@/hooks/assistant/useDeleteAllMemories/useDeleteAllMemories";
import { useDeleteMemory } from "@/hooks/assistant/useDeleteMemory/useDeleteMemory";
import { NotebookPen, Trash2 } from "lucide-react";
import * as React from "react";

import type { AssistantMemory } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { AssistantDeleteDialog } from "./assistant-delete-dialog";
import { AssistantListState } from "./assistant-list-state";

interface AssistantMemoriesProps {
  userId: string;
  /** Whether another chat may take the place of the one in the panel. */
  canSwitch: boolean;
  onOpenChat: (threadId: string) => void;
}

/** Everything the assistant remembers of the researcher, in their own words. */
export function AssistantMemories({ userId, canSwitch, onOpenChat }: AssistantMemoriesProps) {
  const { t } = useTranslation("assistant");
  const { memories, isPending, isError, refetch } = useAssistantMemories(userId);
  const remove = useDeleteMemory(userId);
  const list = React.useRef<HTMLDivElement>(null);

  const listState = (
    <AssistantListState
      isPending={isPending}
      loading={t("memory.loading")}
      failed={t("memory.failed")}
      onRetry={() => {
        void refetch();
        list.current?.focus();
      }}
    />
  );
  if (!memories) return listState;

  const originOf = (text: string, { title }: NonNullable<AssistantMemory["thread"]>) => {
    // A chat can be named after the very sentence, which would then stand here twice.
    const isSame = title.endsWith("…") ? text.startsWith(title.slice(0, -1)) : text === title;
    return isSame ? t("memory.fromChat") : t("memory.from", { title });
  };
  const count = memories.length;
  return (
    <div
      ref={list}
      role="group"
      aria-label={t("lists.memory")}
      tabIndex={-1}
      className="outline-none"
    >
      {isError && listState}
      {count === 0 ? (
        <EmptyState
          className="m-4"
          icon={<NotebookPen aria-hidden />}
          title={t("memory.empty.title")}
          description={t("memory.empty.body")}
        />
      ) : (
        <>
          <p className="text-muted-foreground px-4 pt-3 text-sm">{t("memory.about")}</p>
          <ul className="flex flex-col p-2">
            {memories.map(({ id, kind, text, thread }) => (
              <li key={id} className="flex items-start gap-1 py-2 pl-2">
                <div className="wrap-anywhere flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                  <span className="font-medium">{text}</span>
                  <span className="text-muted-foreground text-xs">
                    {t(`memory.kinds.${kind}`)}
                    {" · "}
                    {thread ? (
                      <button
                        type="button"
                        className="hover:text-foreground focus-visible:ring-ring rounded-sm text-left underline underline-offset-2 outline-none focus-visible:ring-2 disabled:opacity-50"
                        disabled={!canSwitch}
                        onClick={() => onOpenChat(thread.id)}
                      >
                        {originOf(text, thread)}
                      </button>
                    ) : (
                      t("memory.fromDeleted")
                    )}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground"
                  aria-label={t("memory.deleteItem", { text })}
                  title={t("memory.delete")}
                  onClick={() => {
                    remove.mutate({ id });
                    list.current?.focus();
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {count > 1 && (
        <DeleteAllMemories userId={userId} focusAfterRemoval={() => list.current?.focus()} />
      )}
    </div>
  );
}

interface DeleteAllMemoriesProps {
  userId: string;
  /** Takes the focus once the button is gone. */
  focusAfterRemoval: () => void;
}

function DeleteAllMemories({ userId, focusAfterRemoval }: DeleteAllMemoriesProps) {
  const { t } = useTranslation("assistant");
  const remove = useDeleteAllMemories(userId);
  const [isAsking, setIsAsking] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const failure = isOutcomeUnknown(remove.error) ? "memory.notCertain" : "memory.notAllDeleted";
  return (
    <div className="px-4 pb-4">
      <Button ref={trigger} variant="outline" size="sm" onClick={() => setIsAsking(true)}>
        {t("memory.deleteAll")}
      </Button>
      <AssistantDeleteDialog
        isOpen={isAsking}
        title={t("memory.deleteAllTitle")}
        body={t("memory.deleteAllBody")}
        error={remove.isError && t(failure)}
        isPending={remove.isPending}
        onDelete={() => remove.mutate(undefined, { onSuccess: () => setIsAsking(false) })}
        onClose={() => {
          if (remove.isPending) return;
          setIsAsking(false);
          remove.reset();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (trigger.current) trigger.current.focus();
          else focusAfterRemoval();
        }}
      />
    </div>
  );
}
