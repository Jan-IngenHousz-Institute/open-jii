import { AsyncLocalStorage } from "node:async_hooks";

// Only work owned by this read should inherit its cancellation signal.
export const privateRead = new AsyncLocalStorage<AbortSignal>();
