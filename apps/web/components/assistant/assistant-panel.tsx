"use client";

import { refusalOf } from "@/hooks/assistant/refusal";
import type { Refusal } from "@/hooks/assistant/refusal";
import { isRefusal, useAskQuestion } from "@/hooks/assistant/useAskQuestion/useAskQuestion";
import { useAssistantStatus } from "@/hooks/assistant/useAssistantStatus/useAssistantStatus";
import {
  isNotFound,
  useAssistantThread,
} from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { useStopAnswer } from "@/hooks/assistant/useStopAnswer/useStopAnswer";
import { useWatchAnswer } from "@/hooks/assistant/useWatchAnswer/useWatchAnswer";
import { SquarePen } from "lucide-react";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantChat, SpokenState } from "./assistant-chat";
import { AssistantComposer } from "./assistant-composer";
import type { Assistant } from "./assistant-context";
import { AssistantNotice } from "./assistant-notice";
import { AssistantRefusal } from "./assistant-refusal";
import { AssistantShell } from "./assistant-shell";

export function AssistantPanel({ assistant }: { assistant: Assistant }) {
  const { userId, isOpen, threadId, focusRequest, open, setThreadId, withdraw } = assistant;
  const { t } = useTranslation("assistant");

  /** What is in the question box, with the turn it was sent as. */
  const [draft, setDraft] = React.useState<{ text: string; turnId?: string }>({ text: "" });
  const ask = useAskQuestion(userId);
  // Known at once, while `ask` tells of a question only when the panel is drawn again.
  const isSending = React.useRef(false);
  const stop = useStopAnswer(userId);
  const status = useAssistantStatus(userId, isOpen);
  const thread = useAssistantThread(threadId, userId, { isSending: ask.isPending });

  const sent = ask.variables;
  /** A chat that the last question should have started. Without it there is nothing to read. */
  const isUnborn = sent?.threadId === threadId && !thread.data && !isNotFound(ask.error);
  const isGone = isNotFound(thread.error) && !isUnborn;

  const saved = isGone ? undefined : thread.data;
  const title = saved?.title ?? t("newChat");
  const turns = saved?.turns ?? [];
  const running = turns.find(({ state }) => state === "running");
  useWatchAnswer(threadId, running?.id, userId);

  const hasTurn = (id: string | undefined) =>
    thread.data?.turns.some((turn) => turn.id === id) === true;
  const hasArrived = hasTurn(sent?.turnId);
  const text = hasTurn(draft.turnId) ? "" : draft.text;

  const isUnavailable = [ask.error, stop.error, status.error, thread.error].some(
    (error) => refusalOf(error) === "unavailable",
  );
  React.useEffect(() => {
    if (!isUnavailable) return;
    toast({ title: t("unavailable") });
    withdraw();
  }, [isUnavailable, t, withdraw]);

  const send = (question: string) => {
    if (isSending.current) return;
    isSending.current = true;
    // It may have arrived though no answer came back. With the same ids it is asked once.
    const isRepeat =
      sent?.threadId === threadId &&
      sent.question === question &&
      !hasArrived &&
      ask.isError &&
      !isRefusal(ask.error);
    const next = isRepeat
      ? sent
      : {
          threadId: isGone || threadId === null ? crypto.randomUUID() : threadId,
          turnId: crypto.randomUUID(),
          question,
        };
    const isFirst = next.threadId !== threadId || isUnborn;
    if (text.trim() === question) setDraft({ text, turnId: next.turnId });
    setThreadId(next.threadId);
    ask.mutate(next, {
      onError: (error) => {
        // The question that should have started the chat was not taken, so there is no chat.
        if (isFirst && isRefusal(error)) setThreadId(null);
      },
      onSettled: () => {
        isSending.current = false;
      },
    });
  };

  const startNewChat = () => {
    ask.reset();
    isSending.current = false;
    // What was not sent stays in the box.
    setDraft({ text });
    setThreadId(null);
    open();
  };

  const isBlocked = status.data
    ? status.data.isPaused || status.data.questionsLeft === 0
    : refusalOf(ask.error) === "paused" || refusalOf(ask.error) === "limit";
  const chatFailed = thread.isError && !isNotFound(thread.error) && !isUnborn;
  const isChatLoading = thread.isLoading && !isUnborn;

  const isOver: Partial<Record<Refusal, boolean>> = {
    // The status says it itself, and also when it has ended.
    paused: status.data !== undefined,
    limit: status.data !== undefined,
    running: thread.isSuccess && !running,
  };
  const refusal = refusalOf(ask.error);
  const askError = hasArrived || (refusal && isOver[refusal]) ? null : ask.error;
  const accessError = [status.error, thread.error].find((error) => refusalOf(error) === "noAccess");

  return (
    <AssistantShell
      assistant={assistant}
      header={
        <>
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>
            {title}
          </h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("newChat")}
            title={t("newChat")}
            disabled={ask.isPending}
            onClick={startNewChat}
          >
            <SquarePen aria-hidden />
          </Button>
        </>
      }
    >
      {turns.length > 0 ? (
        <AssistantChat
          key={threadId}
          turns={turns}
          onRetry={ask.isPending || isBlocked ? undefined : (turn) => send(turn.question)}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 text-sm">
          {chatFailed ? (
            <AssistantNotice
              title={t("chatFailed")}
              action={
                <Button variant="outline" size="sm" onClick={() => void thread.refetch()}>
                  {t("failed.retry")}
                </Button>
              }
            />
          ) : isChatLoading ? (
            <div className="grid flex-1 place-items-center">
              <Spinner className="text-muted-foreground size-5" aria-label={t("loading")} />
            </div>
          ) : (
            <>
              <h3 className="text-lg font-semibold">{t("firstOpen.title")}</h3>
              <p className="text-muted-foreground">{t("firstOpen.reads")}</p>
              <p className="text-muted-foreground">{t("firstOpen.caution")}</p>
            </>
          )}
        </div>
      )}
      <SpokenState turn={turns.at(-1)} />
      <div className="flex shrink-0 flex-col gap-2 p-3 pt-0">
        <div role="status">
          <AssistantRefusal
            status={status.data}
            error={accessError ?? askError}
            isChatGone={isGone}
          />
        </div>
        <AssistantComposer
          text={text}
          onTextChange={(next) => setDraft({ text: next })}
          state={ask.isPending ? "sending" : running ? "answering" : "idle"}
          isBlocked={isBlocked}
          questionsLeft={status.data?.questionsLeft}
          focusRequest={focusRequest}
          onSend={() => send(text.trim())}
          onStop={() => {
            if (threadId && running && !stop.isPending) {
              stop.mutate(
                { id: threadId, turnId: running.id },
                {
                  onError: (error) => {
                    if (refusalOf(error) === "unavailable") return;
                    toast({
                      title: t("answer.notStopped.title"),
                      description: t("answer.notStopped.body"),
                      variant: "destructive",
                    });
                  },
                },
              );
            }
          }}
        />
      </div>
    </AssistantShell>
  );
}
