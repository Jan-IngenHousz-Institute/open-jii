import z from "zod";

const STORAGE_KEY = "openjii.assistant";

/** What a reload keeps. The text of questions and answers never belongs here. */
const zAssistantPanelState = z.object({
  userId: z.string(),
  isOpen: z.boolean(),
  /** Null for a new chat. */
  threadId: z.guid().nullable(),
});
type AssistantPanelState = z.infer<typeof zAssistantPanelState>;

// Undefined until the tab's storage has been read.
let current: AssistantPanelState | null | undefined;
const listeners = new Set<() => void>();

function readStorage(): AssistantPanelState | null {
  try {
    return zAssistantPanelState.parse(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return null;
  }
}

function write(next: AssistantPanelState | null) {
  current = next;
  try {
    if (next) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage the panel works the same and starts closed after a reload.
  }
  for (const listener of listeners) listener();
}

export function assistantPanelState(): AssistantPanelState | null {
  if (current === undefined) current = readStorage();
  return current;
}

export function subscribeToAssistantPanel(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateAssistantPanel(
  userId: string,
  change: Partial<Omit<AssistantPanelState, "userId">>,
) {
  const known = assistantPanelState();
  const own = known?.userId === userId ? known : { userId, isOpen: false, threadId: null };
  write({ ...own, ...change });
}

export function forgetAssistantPanel() {
  write(null);
}
