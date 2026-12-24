"use client";

import { refusalOf } from "@/hooks/assistant/refusal";
import type { Refusal } from "@/hooks/assistant/refusal";
import { isRefusal, useAskQuestion } from "@/hooks/assistant/useAskQuestion/useAskQuestion";
import { useAssistantStatus } from "@/hooks/assistant/useAssistantStatus/useAssistantStatus";
import {
  isNotFound,
  useAssistantThread,
} from "@/hooks/assistant/useAssistantThread/useAssistantThread";
import { useRecordFeedback } from "@/hooks/assistant/useRecordFeedback/useRecordFeedback";
import { useStopAnswer } from "@/hooks/assistant/useStopAnswer/useStopAnswer";
import { useWatchAnswer } from "@/hooks/assistant/useWatchAnswer/useWatchAnswer";
import * as React from "react";

import type {
  AssistantPage,
  RecordAssistantFeedbackInput,
} from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantChat, SpokenState } from "./assistant-chat";
import { AssistantComposer } from "./assistant-composer";
import type { Assistant } from "./assistant-context";
import { AssistantFeedback } from "./assistant-feedback";
import { AssistantHeader } from "./assistant-header";
import { AssistantLists } from "./assistant-lists";
import { AssistantMode } from "./assistant-mode";
import { AssistantNotice } from "./assistant-notice";
import { AssistantPageChip, useAssistantPage } from "./assistant-page";
import { AssistantPrompts } from "./assistant-prompts";
import { AssistantRefusal } from "./assistant-refusal";
import { AssistantShell } from "./assistant-shell";
import { MemoryContext } from "./parts/memory-part";

export function AssistantPanel({ assistant }: { assistant: Assistant }) {
  const { userId, isOpen, threadId, focusRequest, open, setThreadId, withdraw } = assistant;
  const { t } = useTranslation("assistant");

  /** What is in the question box, with the turn it was sent as. */
  const [draft, setDraft] = React.useState<{ text: string; turnId?: string }>({ text: "" });
  /** Whether the chats and the memory are shown in place of the chat. */
  const [list, setList] = React.useState<"chats" | "memory" | null>(null);
  /** The chat that was left, while the researcher is asked whether it was helpful. */
  const [leftChat, setLeftChat] = React.useState<{
    id: string;
    title: string;
    /** What was missing, as far as it is typed. Undefined until the researcher says No. */
    improvement?: string;
  }>();
  /** The chats that were asked about. A chat read before the answer is saved does not tell. */
  const askedAbout = React.useRef(new Set<string>());

  const { page, leaveOut } = useAssistantPage();
  /** The page that was open at the last question, which "Try again" can ask about another one. */
  const [sentFrom, setSentFrom] = React.useState<string>();
  const ask = useAskQuestion(userId);
  // Known at once, while `ask` tells of a question only when the panel is drawn again.
  const isSending = React.useRef(false);
  const stop = useStopAnswer(userId);
  const feedback = useRecordFeedback(userId);
  const status = useAssistantStatus(userId, isOpen);
  const thread = useAssistantThread(threadId, userId, {
    isSending: ask.isPending,
    isShown: list === null,
  });

  const sent = ask.variables;
  /** A chat that the last question should have started. Without it there is nothing to read. */
  const isUnborn = sent?.threadId === threadId && !thread.data && !isNotFound(ask.error);
  const isGone = isNotFound(thread.error) && !isUnborn;

  const saved = isGone ? undefined : thread.data;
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

  const answerFeedback = (answer: Omit<RecordAssistantFeedbackInput, "id">) => {
    if (!leftChat) return;
    askedAbout.current.add(leftChat.id);
    feedback.mutate(
      { id: leftChat.id, ...answer },
      {
        onError: () => {
          if (answer.answer !== "dismissed") toast({ title: t("feedback.notSaved") });
        },
      },
    );
    setLeftChat(undefined);
  };
  /** Moving on without an answer counts as one, so nobody is asked twice about a chat. */
  const closeFeedback = () =>
    answerFeedback({ answer: leftChat?.improvement === undefined ? "dismissed" : "no" });

  const send = (question: string, about: AssistantPage | undefined) => {
    if (isSending.current) return;
    isSending.current = true;
    closeFeedback();
    // It may have arrived though no answer came back. With the same ids it is asked once.
    const isRepeat =
      sent?.threadId === threadId &&
      sent.question === question &&
      sent.page?.id === about?.id &&
      !hasArrived &&
      ask.isError &&
      !isRefusal(ask.error);
    const next = isRepeat
      ? sent
      : {
          threadId: isGone || threadId === null ? crypto.randomUUID() : threadId,
          turnId: crypto.randomUUID(),
          question,
          page: about,
        };
    const isFirst = next.threadId !== threadId || isUnborn;
    if (text.trim() === question) setDraft({ text, turnId: next.turnId });
    setThreadId(next.threadId);
    setSentFrom(page?.id);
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

  const showChat = () => {
    setList(null);
    open();
  };

  /** To a saved chat, or a new one for null. What was not sent stays in the box. */
  const switchTo = (id: string | null) => {
    ask.reset();
    isSending.current = false;
    setDraft({ text });
    setThreadId(id);
  };

  const startNewChat = () => {
    if (saved) {
      const { id, title } = saved;
      const wasAnswered = turns.some(
        ({ state, answer }) => state !== "running" && answer.some(({ type }) => type === "text"),
      );
      const isAsked = saved.feedback !== null || askedAbout.current.has(id);
      setLeftChat(wasAnswered && !isAsked ? { id, title } : undefined);
    }
    switchTo(null);
    showChat();
  };

  const openChat = (id: string) => {
    if (id !== threadId) {
      closeFeedback();
      switchTo(id);
    }
    showChat();
  };

  const forgetChat = (id: string) => {
    if (id === leftChat?.id) setLeftChat(undefined);
    if (id === threadId) switchTo(null);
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
    // Leaving the page the question was about, not one that was only open at "Try again".
    page: sentFrom === sent?.page?.id && page?.id !== sentFrom,
    running: thread.isSuccess && !running,
  };
  const refusal = refusalOf(ask.error);
  const askError = hasArrived || (refusal && isOver[refusal]) ? null : ask.error;
  const accessError = [status.error, thread.error].find((error) => refusalOf(error) === "noAccess");

  return (
    <AssistantShell
      assistant={assistant}
      header={
        <AssistantHeader
          title={saved?.title ?? t("newChat")}
          isListing={list !== null}
          onListingChange={(next) => (next ? setList("chats") : showChat())}
          canStartChat={!ask.isPending}
          onNewChat={startNewChat}
        />
      }
    >
      {list ? (
        <AssistantLists
          first={list}
          userId={userId}
          threadId={threadId}
          canSwitch={!ask.isPending}
          onOpen={openChat}
          onDeleted={forgetChat}
        />
      ) : (
        <>
          {turns.length > 0 ? (
            <MemoryContext value={{ userId, show: () => setList("memory") }}>
              <AssistantChat
                key={threadId}
                turns={turns}
                onRetry={
                  ask.isPending || isBlocked
                    ? undefined
                    : (turn) => send(turn.question, turn.page ?? undefined)
                }
              />
            </MemoryContext>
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
                  {leftChat && (
                    <AssistantFeedback
                      chat={leftChat.title}
                      improvement={leftChat.improvement}
                      onImprovementChange={(improvement) =>
                        setLeftChat({ ...leftChat, improvement })
                      }
                      onAnswer={(answer) => {
                        answerFeedback(answer);
                        open();
                      }}
                    />
                  )}
                  <h3 className="text-lg font-semibold">{t("firstOpen.title")}</h3>
                  <AssistantPrompts
                    page={page}
                    onChoose={(prompt, topic) => {
                      setDraft({ text: prompt });
                      // With a page that is not available, a general question would be refused.
                      if (topic === "anywhere") leaveOut();
                      open();
                    }}
                  />
                  <p className="text-muted-foreground">
                    {t("firstOpen.reads")}{" "}
                    {status.data &&
                      t(status.data.canMakeChanges ? "firstOpen.changes" : "firstOpen.onlyReads")}
                  </p>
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
                onAskWithoutPage={() => {
                  if (!sent) return;
                  if (sent.page?.id === page?.id) leaveOut();
                  send(sent.question, undefined);
                }}
              />
            </div>
            <AssistantComposer
              text={text}
              onTextChange={(next) => setDraft({ text: next })}
              page={page && <AssistantPageChip page={page} onLeaveOut={leaveOut} />}
              mode={status.data?.canMakeChanges && <AssistantMode userId={userId} />}
              state={ask.isPending ? "sending" : running ? "answering" : "idle"}
              isBlocked={isBlocked}
              questionsLeft={status.data?.questionsLeft}
              focusRequest={focusRequest}
              onSend={() => send(text.trim(), page)}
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
        </>
      )}
    </AssistantShell>
  );
}
