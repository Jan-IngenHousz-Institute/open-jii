import { useDeleteThread } from "@/hooks/assistant/useDeleteThread/useDeleteThread";
import { useRenameThread } from "@/hooks/assistant/useRenameThread/useRenameThread";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import * as React from "react";

import { ASSISTANT_TITLE_MAX_LENGTH } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantThreadSummary } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Input } from "@repo/ui/components/input";

import { AssistantDeleteDialog } from "./assistant-delete-dialog";

interface AssistantChatActionsProps {
  userId: string;
  chat: AssistantThreadSummary;
  onDeleted: (threadId: string) => void;
  /** Takes the focus once the chat and its button are gone. */
  focusAfterRemoval: () => void;
}

export function AssistantChatActions({
  userId,
  chat,
  onDeleted,
  focusAfterRemoval,
}: AssistantChatActionsProps) {
  const { t } = useTranslation("assistant");
  const [action, setAction] = React.useState<"rename" | "delete" | null>(null);
  const [title, setTitle] = React.useState(chat.title);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const titleId = React.useId();
  const rename = useRenameThread(userId);
  const remove = useDeleteThread(userId, onDeleted);
  const isPending = rename.isPending || remove.isPending;

  const close = () => {
    if (isPending) return;
    setAction(null);
    rename.reset();
    remove.reset();
  };
  const giveFocusBack = (event: Event) => {
    event.preventDefault();
    if (trigger.current) trigger.current.focus();
    else focusAfterRemoval();
  };
  const saveTitle = () => {
    if (title.trim() === chat.title) close();
    else rename.mutate({ id: chat.id, title }, { onSuccess: () => setAction(null) });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon"
            className="text-muted-foreground data-[state=open]:bg-accent"
            aria-label={t("chats.actions", { title: chat.title })}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setTitle(chat.title);
              setAction("rename");
            }}
          >
            <Pencil aria-hidden />
            {t("chats.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setAction("delete")}>
            <Trash2 aria-hidden />
            {t("chats.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={action === "rename"} onOpenChange={(isOpen) => !isOpen && close()}>
        <DialogContent
          className="ph-no-capture sm:max-w-md"
          aria-describedby={undefined}
          onCloseAutoFocus={giveFocusBack}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveTitle();
            }}
          >
            <DialogHeader>
              <DialogTitle id={titleId}>{t("chats.renameTitle")}</DialogTitle>
            </DialogHeader>
            <Input
              aria-labelledby={titleId}
              autoComplete="off"
              maxLength={ASSISTANT_TITLE_MAX_LENGTH}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            {rename.isError && (
              <p role="alert" className="text-destructive text-sm">
                {t("chats.renameFailed")}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={isPending} onClick={close}>
                {t("chats.cancel")}
              </Button>
              <Button type="submit" isLoading={isPending} disabled={isPending || !title.trim()}>
                {t("chats.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AssistantDeleteDialog
        isOpen={action === "delete"}
        title={t("chats.deleteTitle")}
        body={t("chats.deleteBody", { title: chat.title })}
        error={remove.isError && t("chats.deleteFailed")}
        isPending={isPending}
        onDelete={() => remove.mutate(chat.id)}
        onClose={close}
        onCloseAutoFocus={giveFocusBack}
      />
    </>
  );
}
