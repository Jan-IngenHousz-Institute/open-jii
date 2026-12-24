"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { ASSISTANT_OPEN_EVENT } from "./assistant-events";
import {
  assistantPanelState,
  forgetAssistantPanel,
  subscribeToAssistantPanel,
  updateAssistantPanel,
} from "./assistant-storage";

export interface Assistant {
  userId: string;
  isOpen: boolean;
  /** The chat in the panel, or null for a new one. */
  threadId: string | null;
  /** Grows each time the researcher asks for the panel, so the question box takes the focus. */
  focusRequest: number;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  open: () => void;
  close: () => void;
  setThreadId: (threadId: string | null) => void;
  /** The server no longer offers the assistant to this person. */
  withdraw: () => void;
}

const AssistantContext = React.createContext<Assistant | null>(null);

/** Null while the assistant is not offered to the person who is signed in. */
export function useAssistant(): Assistant | null {
  return React.useContext(AssistantContext);
}

const nothingStored = () => null;

/** `isEnabled` is the flag as the server read it for `userId`, and holds for nobody else. */
export function AssistantProvider({
  userId,
  isEnabled,
  children,
}: {
  userId: string;
  isEnabled: boolean;
  children: React.ReactNode;
}) {
  const principal = usePrincipal();
  const queryClient = useQueryClient();
  const stored = React.useSyncExternalStore(
    subscribeToAssistantPanel,
    assistantPanelState,
    nothingStored,
  );
  const [withdrawnFor, setWithdrawnFor] = React.useState<string | null>(null);
  const [focusRequest, setFocusRequest] = React.useState(0);
  const buttonRef = React.useRef<HTMLButtonElement>(null);

  const isOffered = isEnabled && principal.userId === userId && withdrawnFor !== userId;
  const own = stored?.userId === userId ? stored : null;
  const isOpen = own?.isOpen ?? false;
  const threadId = own?.threadId ?? null;

  const isForeign = stored !== null && !principal.isPending && principal.userId !== stored.userId;
  React.useEffect(() => {
    if (!isForeign) return;
    forgetAssistantPanel();
    queryClient.removeQueries({ queryKey: orpc.assistant.key() });
  }, [isForeign, queryClient]);

  const open = React.useCallback(() => {
    updateAssistantPanel(userId, { isOpen: true });
    setFocusRequest((count) => count + 1);
  }, [userId]);

  React.useEffect(() => {
    if (!isOffered) return;
    window.addEventListener(ASSISTANT_OPEN_EVENT, open);
    return () => window.removeEventListener(ASSISTANT_OPEN_EVENT, open);
  }, [isOffered, open]);

  const assistant = React.useMemo<Assistant | null>(
    () =>
      isOffered
        ? {
            userId,
            isOpen,
            threadId,
            focusRequest,
            buttonRef,
            open,
            close: () => {
              const isFocusInside = document.activeElement?.closest("[data-assistant-panel]");
              updateAssistantPanel(userId, { isOpen: false });
              if (isFocusInside) buttonRef.current?.focus();
            },
            setThreadId: (next) => updateAssistantPanel(userId, { threadId: next }),
            withdraw: () => {
              forgetAssistantPanel();
              setWithdrawnFor(userId);
            },
          }
        : null,
    [isOffered, userId, isOpen, threadId, focusRequest, open],
  );

  return <AssistantContext.Provider value={assistant}>{children}</AssistantContext.Provider>;
}
