import { ArrowDown } from "lucide-react";
import * as React from "react";

import type { AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { AssistantAnswer, failureKey } from "./assistant-answer";

const NEAR_END_PX = 24;
const KEYS_UP = ["ArrowUp", "PageUp", "Home"];

/** Keeps the end in view while the content grows, until the researcher scrolls up. */
function useFollowEnd() {
  const viewport = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const isFollowing = React.useRef(true);
  const top = React.useRef(0);
  const height = React.useRef(0);
  const [isAway, setIsAway] = React.useState(false);

  /** Remembers where it went, so that `onScroll` does not take the move for the researcher's. */
  const moveTo = React.useCallback((element: HTMLElement, position: number) => {
    element.scrollTop = position;
    top.current = element.scrollTop;
  }, []);

  const toEnd = React.useCallback(() => {
    isFollowing.current = true;
    setIsAway(false);
    if (viewport.current) moveTo(viewport.current, viewport.current.scrollHeight);
  }, [moveTo]);

  /** One notch or key press comes only once, and `onScroll` may have to pass over its move. */
  const leaveEnd = () => {
    if (!viewport.current?.scrollTop) return;
    isFollowing.current = false;
    setIsAway(true);
  };
  const onWheel = ({ deltaY }: React.WheelEvent) => {
    if (deltaY < 0) leaveEnd();
  };
  const onKeyDown = ({ key }: React.KeyboardEvent) => {
    if (KEYS_UP.includes(key)) leaveEnd();
  };

  const onScroll = () => {
    const element = viewport.current;
    if (!element) return;
    const moved = element.scrollTop - top.current;
    const isResized = element.scrollHeight !== height.current;
    height.current = element.scrollHeight;
    // The browser itself moves the box when its content changes, and tells of it before the
    // observer does. The observer then decides where the box belongs.
    if (isResized) return;
    top.current = element.scrollTop;
    const isAtEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= NEAR_END_PX;
    if (isAtEnd && moved > 0) isFollowing.current = true;
    else if (!isAtEnd && moved < 0) isFollowing.current = false;
    setIsAway(!isFollowing.current);
  };

  React.useEffect(() => {
    const element = viewport.current;
    if (!element || !content.current) return;
    let wasHidden = false;
    const observer = new ResizeObserver(() => {
      const isHidden = element.clientHeight === 0;
      height.current = element.scrollHeight;
      if (!isHidden) {
        if (isFollowing.current) moveTo(element, element.scrollHeight);
        // A closed panel is not laid out, and a browser may forget where it was.
        else if (wasHidden) moveTo(element, top.current);
      }
      wasHidden = isHidden;
    });
    observer.observe(element);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [moveTo]);

  return { viewport, content, isAway, toEnd, listeners: { onWheel, onKeyDown, onScroll } };
}

/**
 * Says that an answer started and how it ended. A chat that was already over says nothing. A screen
 * reader hears only what changes in an element it knows, so this is there before the first turn.
 */
export function SpokenState({ turn }: { turn: AssistantTurn | undefined }) {
  const { t } = useTranslation("assistant");
  const [heard, setHeard] = React.useState({ id: turn?.id, state: turn?.state, text: "" });

  if (heard.id !== turn?.id || heard.state !== turn?.state) {
    let text = "";
    if (turn?.state === "running") text = t("answer.started");
    else if (turn && heard.id === turn.id) {
      text =
        turn.state === "failed"
          ? t(`failed.${failureKey(turn.failureReason)}.title`)
          : t(turn.state === "stopped" ? "answer.stopped" : "answer.finished");
    }
    setHeard({ id: turn?.id, state: turn?.state, text });
  }
  return (
    <p className="sr-only" role="status">
      {heard.text}
    </p>
  );
}

interface AssistantChatProps {
  turns: AssistantTurn[];
  onRetry?: (turn: AssistantTurn) => void;
}

export function AssistantChat({ turns, onRetry }: AssistantChatProps) {
  const { t } = useTranslation("assistant");
  const { viewport, content, isAway, toEnd, listeners } = useFollowEnd();
  const last = turns.at(-1);

  // A question the researcher just asked is where they want to look.
  React.useEffect(toEnd, [last?.id, toEnd]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={viewport}
        role="region"
        aria-label={t("chat")}
        tabIndex={0}
        className="focus-visible:ring-ring/50 min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-inset"
        {...listeners}
      >
        <div ref={content} className="flex flex-col gap-5 p-4">
          {turns.map((turn) => (
            <article
              key={turn.id}
              aria-busy={turn.state === "running"}
              className="flex flex-col gap-3"
            >
              <p className="bg-secondary text-secondary-foreground wrap-anywhere max-w-[88%] self-end whitespace-pre-wrap rounded-lg px-3 py-2 text-sm">
                <span className="sr-only">{t("asked")} </span>
                {turn.question}
              </p>
              <AssistantAnswer
                turn={turn}
                onRetry={turn === last && onRetry ? () => onRetry(turn) : undefined}
              />
            </article>
          ))}
        </div>
      </div>
      {isAway && (
        <Button
          variant="outline"
          size="sm"
          // In a row of its own, so that it covers no text.
          className="my-2 self-center rounded-full"
          onClick={toEnd}
        >
          <ArrowDown aria-hidden />
          {t("toEnd")}
        </Button>
      )}
    </div>
  );
}
