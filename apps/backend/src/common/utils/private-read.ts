import { AsyncLocalStorage } from "node:async_hooks";

// SQL and driver errors can contain filters or cells. Keep the policy with the async work,
// including failures after the caller has timed out. Shared cache loads have no caller deadline.
export const privateRead = new AsyncLocalStorage<{ signal?: AbortSignal }>();
