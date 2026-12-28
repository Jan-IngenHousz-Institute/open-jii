import { ArrowUp, Square } from "lucide-react";
import * as React from "react";

import { ASSISTANT_QUESTION_MAX_LENGTH } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group";
import { useIsMobile } from "@repo/ui/hooks/use-mobile";

interface AssistantComposerProps {
  text: string;
  onTextChange: (text: string) => void;
  /** What the question is about, shown above it. */
  page: React.ReactNode;
  /** The choice whether changes wait for a yes. */
  mode: React.ReactNode;
  /** Whether the question is on its way, or an answer is arriving. */
  state: "idle" | "sending" | "answering";
  /** Whether the server would refuse any question now. */
  isBlocked: boolean;
  questionsLeft: number | undefined;
  focusRequest: number;
  onSend: () => void;
  onStop: () => void;
}

export function AssistantComposer({
  text,
  onTextChange,
  page,
  mode,
  state,
  isBlocked,
  questionsLeft,
  focusRequest,
  onSend,
  onStop,
}: AssistantComposerProps) {
  const { t } = useTranslation("assistant");
  const input = React.useRef<HTMLTextAreaElement>(null);
  const tooLongId = React.useId();
  const isPhone = useIsMobile();

  // On a phone the keyboard would cover the chat, so the researcher taps the box when ready.
  React.useEffect(() => {
    if (focusRequest > 0 && !isPhone) input.current?.focus();
  }, [focusRequest, isPhone]);

  const { length } = text.trim();
  const isTooLong = length > ASSISTANT_QUESTION_MAX_LENGTH;
  const isAnswering = state === "answering";
  const canSend = state === "idle" && !isBlocked && length > 0 && !isTooLong;

  return (
    <div>
      <InputGroup className="bg-background">
        {page && (
          <InputGroupAddon align="block-start" className="px-2 pb-0 pt-2">
            {page}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={input}
          aria-label={t("composer.label")}
          placeholder={t("composer.placeholder")}
          autoComplete="off"
          enterKeyHint="send"
          className="max-h-40 min-h-11 px-3 pb-0"
          value={text}
          readOnly={state === "sending"}
          aria-invalid={isTooLong}
          aria-describedby={isTooLong ? tooLongId : undefined}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canSend) onSend();
          }}
        />
        <InputGroupAddon align="block-end" className="pb-2 pr-2">
          {mode}
          <span className="ml-auto text-right text-xs font-normal">
            {questionsLeft !== undefined && t("composer.left", { count: questionsLeft })}
          </span>
          {/* One button, so that the focus stays on it when a question becomes an answer. */}
          <InputGroupButton
            variant="default"
            size="icon-sm"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-label={t(isAnswering ? "composer.stop" : "composer.send")}
            title={t(isAnswering ? "composer.stop" : "composer.send")}
            aria-disabled={!isAnswering && !canSend}
            onClick={() => {
              if (isAnswering) onStop();
              else if (canSend) onSend();
            }}
          >
            {isAnswering ? (
              <Square className="fill-current" aria-hidden />
            ) : (
              <ArrowUp aria-hidden />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {/* Always there, since a screen reader hears only what changes in an element it knows. */}
      <div role="status">
        {isTooLong && (
          <p id={tooLongId} className="text-destructive pt-2 text-xs">
            {t("composer.tooLong", { count: length, max: ASSISTANT_QUESTION_MAX_LENGTH })}
          </p>
        )}
      </div>
    </div>
  );
}
