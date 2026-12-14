"use client";

import { useChat } from "@tanstack/ai-react";
import { fromChatTransport } from "@tanstack/ai-vercel-compat";
import { DefaultChatTransport } from "ai";
import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";
import { env } from "~/env";

import {
  assistantRequest,
  assistantStreamPath,
} from "@repo/api/domains/assistant/assistant-spike.schema";
import type { AssistantRequest } from "@repo/api/domains/assistant/assistant-spike.schema";
import { Button } from "@repo/ui/components/button";

const connection = fromChatTransport(
  new DefaultChatTransport({
    api: new URL(assistantStreamPath, env.NEXT_PUBLIC_API_URL).href,
    credentials: "include",
    prepareSendMessagesRequest: ({ body }) => ({ body: assistantRequest.parse(body) }),
  }),
);

export function AssistantPanel() {
  const [runtime, setRuntime] = useState<AssistantRequest["runtime"]>("nest");
  const [draft, setDraft] = useState("");
  const [stopped, setStopped] = useState(false);
  const { messages, sendMessage, isLoading, stop, clear, error } = useChat({
    threadId: "spike",
    connection,
  });

  function send() {
    const message = draft.trim();
    if (!message || isLoading) return;
    clear();
    setStopped(false);
    setDraft("");
    void sendMessage(message, { body: { runtime, message, threadId: crypto.randomUUID() } });
  }

  return (
    <section className="mx-auto w-full max-w-2xl p-4 sm:py-10" aria-label="Assistant comparison">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs font-medium">Development only</p>
          <h1 className="text-xl font-semibold">Assistant comparison</h1>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Runtime
          <select
            className="bg-card rounded-md border px-3 py-2"
            disabled={isLoading}
            value={runtime}
            onChange={(event) => setRuntime(event.target.value === "nest" ? "nest" : "databricks")}
          >
            <option value="nest">Nest AI</option>
            <option value="databricks">Databricks</option>
          </select>
        </label>
      </div>
      <div className="bg-card rounded-lg border p-4 shadow-sm">
        <div className="min-h-48 space-y-3 pb-5 text-sm" aria-live="polite">
          {!messages.length && !error && (
            <p className="text-muted-foreground">
              Ask about your experiments. Each question starts a new turn.
            </p>
          )}
          {messages.map((message) => (
            <div
              key={message.id}
              className={
                message.role === "user"
                  ? "bg-secondary ml-auto w-fit max-w-[90%] rounded-lg px-3 py-2"
                  : "space-y-2"
              }
            >
              {message.parts.map((part, index) => {
                if (part.type === "text")
                  return (
                    <p key={index} className="whitespace-pre-wrap break-words leading-6">
                      {part.content}
                    </p>
                  );
                if (part.type === "tool-call")
                  return (
                    <div
                      key={part.id}
                      className="bg-muted flex flex-wrap justify-between gap-2 rounded-md px-3 py-2"
                    >
                      <code>{part.name}</code>
                      <span>
                        {part.state === "error"
                          ? "Tool failed"
                          : part.state === "complete"
                            ? "Done"
                            : stopped
                              ? "Stopped"
                              : "Running"}
                      </span>
                    </div>
                  );
                if (part.type === "tool-result" && part.state === "error")
                  return (
                    <p key={part.toolCallId} role="alert" className="text-destructive">
                      {part.error ?? "The tool could not complete this read."}
                    </p>
                  );
                return null;
              })}
            </div>
          ))}
          {stopped ? (
            <p role="status" className="text-muted-foreground">
              Stopped
            </p>
          ) : error ? (
            <p className="text-destructive" role="alert">
              The assistant could not finish this turn. Check the runtime and try again.
            </p>
          ) : isLoading ? (
            <p role="status" className="text-primary">
              Answering…
            </p>
          ) : null}
        </div>
        <form
          className="flex items-end gap-3 border-t pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            className="border-input min-w-0 flex-1 resize-none rounded-md border p-3 text-sm"
            aria-label="Question"
            rows={2}
            placeholder="Ask a question"
            maxLength={16000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {isLoading ? (
            <Button
              key="stop"
              type="button"
              variant="outline"
              onClick={() => {
                setStopped(true);
                stop();
              }}
            >
              <Square size={14} />
              Stop
            </Button>
          ) : (
            <Button key="send" disabled={!draft.trim()} type="submit">
              <ArrowUp size={16} />
              Send
            </Button>
          )}
        </form>
      </div>
    </section>
  );
}
