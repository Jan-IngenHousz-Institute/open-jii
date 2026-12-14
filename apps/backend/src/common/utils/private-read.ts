import { AsyncLocalStorage } from "node:async_hooks";

// Only work owned by this read should inherit its cancellation signal.
export const privateRead = new AsyncLocalStorage<AbortSignal>();

// A tool can issue several reads. Stop closes only queries owned by this turn.
export const assistantRead = new AsyncLocalStorage<AbortSignal>();
