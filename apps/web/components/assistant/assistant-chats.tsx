import { useAssistantThreads } from "@/hooks/assistant/useAssistantThreads/useAssistantThreads";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTime, formatRelativeTime } from "@/util/date";
import { MessagesSquare } from "lucide-react";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { AssistantChatActions } from "./assistant-chat-actions";
import { AssistantListState } from "./assistant-list-state";

interface AssistantChatsProps {
  userId: string;
  /** The chat in the panel, or null for a new one. */
  threadId: string | null;
  /** Whether another chat may take the place of the one in the panel. */
  canSwitch: boolean;
  onOpen: (threadId: string) => void;
  onDeleted: (threadId: string) => void;
}

/** The researcher's earlier chats. */
export function AssistantChats({
  userId,
  threadId,
  canSwitch,
  onOpen,
  onDeleted,
}: AssistantChatsProps) {
  const { t } = useTranslation("assistant");
  const locale = useLocale();
  const list = React.useRef<HTMLDivElement>(null);
  const { threads, ...chats } = useAssistantThreads(userId);
  /** Where the page the researcher asked for starts. Its button is gone, so the focus goes there. */
  const [moreFrom, setMoreFrom] = React.useState<number>();

  const listState = (
    <AssistantListState
      isPending={chats.isPending}
      loading={t("chats.loading")}
      failed={t("chats.failed")}
      onRetry={() => {
        void chats.refetch();
        list.current?.focus();
      }}
    />
  );
  if (!chats.data) return listState;

  return (
    <div
      ref={list}
      role="group"
      aria-label={t("lists.chats")}
      tabIndex={-1}
      className="outline-none"
    >
      {chats.isRefetchError && listState}
      {threads.length === 0 ? (
        <EmptyState
          className="m-4"
          icon={<MessagesSquare aria-hidden />}
          title={t("chats.empty.title")}
          description={t("chats.empty.body")}
        />
      ) : (
        <ul className="flex flex-col p-2">
          {threads.map((chat, index) => (
            <li key={chat.id} className="flex items-center gap-1">
              <Button
                variant="ghost"
                className="aria-[current=true]:bg-accent h-auto min-w-0 flex-1 flex-col items-start gap-0.5 whitespace-normal px-2 py-2 text-left"
                aria-current={chat.id === threadId}
                autoFocus={index === moreFrom}
                disabled={!canSwitch && chat.id !== threadId}
                onClick={() => onOpen(chat.id)}
              >
                <span className="wrap-anywhere line-clamp-2">{chat.title}</span>
                <span className="text-muted-foreground text-xs font-normal">
                  <time dateTime={chat.lastUsedAt} title={formatDateTime(chat.lastUsedAt, locale)}>
                    {formatRelativeTime(chat.lastUsedAt, locale)}
                  </time>
                  {chat.isWaitingForYes && ` · ${t("chats.waiting")}`}
                  {chat.didLastAnswerFail && (
                    <span className="text-destructive"> · {t("chats.lastFailed")}</span>
                  )}
                </span>
              </Button>
              <AssistantChatActions
                userId={userId}
                chat={chat}
                onDeleted={onDeleted}
                focusAfterRemoval={() => list.current?.focus()}
              />
            </li>
          ))}
        </ul>
      )}
      {chats.hasNextPage && (
        <div className="flex flex-col items-center gap-2 px-4 pb-4">
          {chats.isFetchNextPageError && (
            <p role="alert" className="text-destructive text-sm">
              {t("chats.moreFailed")}
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            isLoading={chats.isFetchingNextPage}
            onClick={() => {
              setMoreFrom(threads.length);
              void chats.fetchMore();
            }}
          >
            {t("chats.more")}
          </Button>
        </div>
      )}
    </div>
  );
}
