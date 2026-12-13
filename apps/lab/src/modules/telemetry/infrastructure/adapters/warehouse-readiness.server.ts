const readinessBudgetMs = 15 * 60_000;
const requestBudgetMs = 30_000;
const statementId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Failure = "deadline" | "interrupted" | "http_failed" | "invalid_response" | "statement_failed";
export class WarehouseReadinessError extends Error {
  readonly code: Failure;
  readonly cancellationFailed: boolean;

  constructor(code: Failure, cancellationFailed = false) {
    super(`Warehouse readiness ${code}${cancellationFailed ? "; cancellation failed" : ""}`);
    this.code = code;
    this.cancellationFailed = cancellationFailed;
    this.name = "WarehouseReadinessError";
  }
}
interface Connection {
  origin: string;
  path: string;
  clientId?: string;
  clientSecret?: string;
  token?: string;
}
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

// SELECT 1 can start the configured warehouse with its existing CAN USE right.
// Provisioning has its own deadline; fleet statements retain their 300s limit.
export async function ensureWarehouseReady(
  connection: Connection,
  options: { signal?: AbortSignal; clock?: () => number } = {},
) {
  const clock = options.clock ?? (() => performance.now());
  const started = clock(),
    deadline = started + readinessBudgetMs;
  const interrupted = new AbortController();
  const interrupt = () => interrupted.abort();
  process.on("SIGTERM", interrupt);
  process.on("SIGINT", interrupt);
  options.signal?.addEventListener("abort", interrupt, { once: true });
  if (options.signal?.aborted) interrupt();
  let id: string | undefined,
    terminal = false;
  let token = connection.token;
  const request = async (
    method: string,
    path: string,
    body?: string,
    auth?: string,
    contentType = "application/json",
    cancel = false,
  ) => {
    const remaining = deadline - clock();
    if (!cancel && interrupted.signal.aborted) throw new WarehouseReadinessError("interrupted");
    if (!cancel && remaining <= 0) throw new WarehouseReadinessError("deadline");
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (!cancel) interrupted.signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, cancel ? 10_000 : Math.min(requestBudgetMs, remaining));
    try {
      const response = await fetch(connection.origin + path, {
        method,
        body,
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          Authorization: auth ?? `Bearer ${token}`,
          "Content-Type": contentType,
        },
      });
      if (!response.ok) throw new WarehouseReadinessError("http_failed");
      const value: unknown = await response.json();
      const createdId = object(value).statement_id;
      if (
        method === "POST" &&
        path === "/api/2.0/sql/statements" &&
        typeof createdId === "string" &&
        statementId.test(createdId)
      )
        id = createdId;
      if (!cancel && interrupted.signal.aborted) throw new WarehouseReadinessError("interrupted");
      if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new WarehouseReadinessError("invalid_response");
      return object(value);
    } finally {
      clearTimeout(timeout);
      interrupted.signal.removeEventListener("abort", abort);
    }
  };
  try {
    if (connection.clientId && connection.clientSecret) {
      const value = await request(
        "POST",
        "/oidc/v1/token",
        new URLSearchParams({
          grant_type: "client_credentials",
          scope: "all-apis",
        }).toString(),
        `Basic ${Buffer.from(`${connection.clientId}:${connection.clientSecret}`).toString("base64")}`,
        "application/x-www-form-urlencoded",
      );
      token = typeof value.access_token === "string" ? value.access_token : undefined;
    }
    if (!token || token.trim() !== token || /[\r\n]/.test(token))
      throw new WarehouseReadinessError("invalid_response");
    const warehouse = connection.path.match(/^\/sql\/1\.0\/warehouses\/([a-f0-9]+)$/i)?.[1];
    if (!warehouse) throw new WarehouseReadinessError("invalid_response");
    let value = await request(
      "POST",
      "/api/2.0/sql/statements",
      JSON.stringify({
        warehouse_id: warehouse,
        statement: "SELECT 1",
        wait_timeout: "0s",
        on_wait_timeout: "CONTINUE",
        disposition: "INLINE",
        format: "JSON_ARRAY",
        row_limit: 1,
      }),
    );
    if (typeof value.statement_id !== "string" || !statementId.test(value.statement_id))
      throw new WarehouseReadinessError("invalid_response");
    id = value.statement_id;
    while (true) {
      if (clock() >= deadline) throw new WarehouseReadinessError("deadline");
      if (value.statement_id !== id) throw new WarehouseReadinessError("invalid_response");
      const state = object(value.status).state;
      if (state === "SUCCEEDED") {
        terminal = true;
        return;
      }
      if (["FAILED", "CANCELED", "CLOSED"].includes(String(state))) {
        terminal = true;
        throw new WarehouseReadinessError("statement_failed");
      }
      if (state !== "PENDING" && state !== "RUNNING")
        throw new WarehouseReadinessError("invalid_response");
      const remaining = deadline - clock();
      if (remaining <= 0) throw new WarehouseReadinessError("deadline");
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          interrupted.signal.removeEventListener("abort", abort);
          reject(new WarehouseReadinessError("interrupted"));
        };
        const timer = setTimeout(
          () => {
            interrupted.signal.removeEventListener("abort", abort);
            resolve();
          },
          Math.min(5000, remaining),
        );
        interrupted.signal.addEventListener("abort", abort, { once: true });
        if (interrupted.signal.aborted) abort();
      });
      value = await request("GET", `/api/2.0/sql/statements/${id}`);
    }
  } catch (error) {
    const code = interrupted.signal.aborted
      ? "interrupted"
      : clock() >= deadline
        ? "deadline"
        : error instanceof WarehouseReadinessError
          ? error.code
          : "http_failed";
    let cancellationFailed = false;
    if (id && !terminal) {
      try {
        await request(
          "POST",
          `/api/2.0/sql/statements/${id}/cancel`,
          undefined,
          undefined,
          "application/json",
          true,
        );
      } catch {
        cancellationFailed = true;
      }
    }
    throw new WarehouseReadinessError(code, cancellationFailed);
  } finally {
    process.removeListener("SIGTERM", interrupt);
    process.removeListener("SIGINT", interrupt);
    options.signal?.removeEventListener("abort", interrupt);
  }
}
