import { useAssistantMemories } from "@/hooks/assistant/useAssistantMemories/useAssistantMemories";
import { useDeleteMemory } from "@/hooks/assistant/useDeleteMemory/useDeleteMemory";
import { Check, NotebookPen } from "lucide-react";
import * as React from "react";

import type {
  AssistantAnswer,
  AssistantMemoryPart,
} from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface Memory {
  userId: string;
  /** Opens the list of everything that is remembered. */
  show: () => void;
}

export const MemoryContext = React.createContext<Memory | null>(null);

const LINE = "text-muted-foreground wrap-anywhere flex items-start gap-1.5 text-xs leading-6";
const ICON = "mt-1 size-4 shrink-0";

/** The delete button of an item, unless it is known to be gone, wherever it was deleted. */
function ItemState({ id, text, userId }: { id: string; text: string; userId: string }) {
  const { t } = useTranslation("assistant");
  const { memories, deleted, dataUpdatedAt } = useAssistantMemories(userId);
  const remove = useDeleteMemory(userId);
  const [shownAt] = React.useState(Date.now);
  const state = React.useRef<HTMLSpanElement>(null);

  // A list read before this line was there may not have had the item yet.
  const isListed = dataUpdatedAt < shownAt || memories?.some((memory) => memory.id === id);
  const isGone = deleted.includes(id) || !isListed;
  return (
    <span ref={state} tabIndex={-1} className="outline-none">
      {isGone ? (
        t("memory.gone")
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="text-foreground h-6 px-1.5 text-xs"
          aria-label={t("memory.deleteItem", { text })}
          onClick={() => {
            remove.mutate({ id });
            state.current?.focus();
          }}
        >
          {t("memory.delete")}
        </Button>
      )}
    </span>
  );
}

/** What this answer changed in the memory. */
export function MemoryPart({ part }: { part: AssistantMemoryPart }) {
  const { t } = useTranslation("assistant");
  const memory = React.use(MemoryContext);
  const { action, id, text, previousText } = part;
  return (
    <div className={LINE}>
      <Check className={ICON} aria-hidden />
      <div className="min-w-0">
        {t(action === "removed" ? "memory.removed" : "memory.saved", { text })}{" "}
        {memory && action !== "removed" && <ItemState id={id} text={text} userId={memory.userId} />}
        {previousText && <p>{t("memory.previous", { text: previousText })}</p>}
      </div>
    </div>
  );
}

/** What this answer took from the memory. It is no evidence, so it is not among the sources. */
export function UsedMemories({ answer }: { answer: AssistantAnswer }) {
  const { t } = useTranslation("assistant");
  const memory = React.use(MemoryContext);
  // An item that this answer saved has its own line already.
  const saved = answer.flatMap((part) => (part.type === "memory" ? [part.id] : []));
  const used = answer.flatMap((part) =>
    part.type === "source" && part.source.kind === "memory" && !saved.includes(part.source.id)
      ? [part.source]
      : [],
  );
  if (!memory || used.length === 0) return null;
  return (
    <div className={LINE}>
      <NotebookPen className={ICON} aria-hidden />
      <div className="min-w-0">
        <Button
          variant="link"
          className="h-auto p-0 text-xs underline"
          title={t("memory.show")}
          onClick={memory.show}
        >
          {t("memory.used")}
        </Button>
        {used.map(({ id, text }) => (
          <p key={id}>{t("memory.quoted", { text })}</p>
        ))}
      </div>
    </div>
  );
}
