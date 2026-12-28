import { getOpenAPIError } from "@repo/api/shared/openapi-error";

const MAX_RECONNECT_MS = 2 * 60_000;
/** The backend sends a heartbeat every 20 s, so this long without one is a connection that died. */
const SILENT_AFTER_MS = 45_000;
/** Answers a retry would get again. */
const REFUSED_STATUSES = new Set([401, 403, 404]);

interface StreamHandlers<Event> {
  open: (signal: AbortSignal) => Promise<AsyncIterable<Event>>;
  /** The wait after the first drop, which doubles from there. */
  reconnectMs: number;
  onConnect?: () => void;
  onEvent: (event: Event) => void;
  onDrop: (isRefused: boolean) => void;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Listens until `signal` aborts, reconnecting with a growing, jittered wait after a stream that
 * ended, dropped or fell silent, and giving up on an answer a retry would get again.
 */
export async function followStream<Event>(
  signal: AbortSignal,
  { open, reconnectMs, onConnect, onEvent, onDrop }: StreamHandlers<Event>,
): Promise<void> {
  let attempt = 0;
  // Read through a call, since the stream's awaits can abort the signal between two reads.
  const isStopped = () => signal.aborted;

  while (!isStopped()) {
    onConnect?.();
    const connectedAt = Date.now();
    const connection = new AbortController();
    const hangUp = () => connection.abort();
    signal.addEventListener("abort", hangUp, { once: true });
    let silence = setTimeout(hangUp, SILENT_AFTER_MS);

    try {
      for await (const event of await open(connection.signal)) {
        // An event read before the page stopped listening can arrive after it did.
        if (isStopped()) {
          return;
        }
        clearTimeout(silence);
        silence = setTimeout(hangUp, SILENT_AFTER_MS);
        onEvent(event);
      }
    } catch (error) {
      const isRefused = REFUSED_STATUSES.has(getOpenAPIError(error)?.status ?? 0);
      if (isRefused) {
        if (!isStopped()) {
          onDrop(true);
        }
        return;
      }
    } finally {
      clearTimeout(silence);
      signal.removeEventListener("abort", hangUp);
    }
    if (isStopped()) {
      return;
    }

    // A stream that ends soon after it opens lengthens the wait though it sent events. One that held
    // past the longest wait, as one ending at its lifetime has, starts the wait over.
    const hasHeld = Date.now() - connectedAt >= MAX_RECONNECT_MS;
    if (hasHeld) {
      attempt = 0;
    }
    onDrop(false);
    const backoffMs = Math.min(reconnectMs * 2 ** attempt, MAX_RECONNECT_MS);
    await sleep((0.5 + Math.random()) * backoffMs, signal);
    attempt += 1;
  }
}
