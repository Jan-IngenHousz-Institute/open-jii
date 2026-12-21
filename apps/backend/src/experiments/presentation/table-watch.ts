import type { McpServer } from "@modelcontextprotocol/server";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { McpServing } from "@nestjs/mcp";

import { contract } from "@repo/api/contract";
import { zExperimentTablesEvent } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { zExperimentIdPathParam } from "@repo/api/domains/experiment/experiment.schema";
import { isDelegable } from "@repo/api/shared/publication";

import type { McpCaller } from "../../authorization/mcp-caller";
import type { ApiGrant, ApiGrantService } from "../../common/modules/mcp/services/auth/api-grant";
import type { McpCalls, Settled } from "../../common/modules/mcp/services/calls/mcp-calls";
import type { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import type { WatchExperimentTablesUseCase } from "../application/use-cases/experiment-data/watch-experiment-tables";

export const tableWatchName = "experiments_watchExperimentTables";
const exits = {
  PROGRESS_REQUIRED: { outcome: "refused", reason: "invalid_argument" },
  FORBIDDEN: { outcome: "refused", reason: "forbidden" },
  TOO_LARGE: { outcome: "refused", reason: "rejected" },
  UNAVAILABLE: { outcome: "failed", reason: "error" },
  INTERRUPTED: { outcome: "failed", reason: "error" },
  STOPPED: { outcome: "refused", reason: "cancelled" },
} satisfies Record<string, Settled>;
type Exit = keyof typeof exits;

export interface TableWatch {
  grants: Pick<ApiGrantService, "require">;
  calls: Pick<McpCalls, "note">;
  caller: Pick<McpCaller, "resolve">;
  dataSource: Pick<ExperimentDataSourceService, "sourceFor">;
  watch: Pick<WatchExperimentTablesUseCase, "openDelegated">;
}

// This is a separate, opt-in SDK tool. The unary registrar would resend the last yield on exit.
export function registerTableWatch(
  server: McpServer,
  serving: McpServing,
  deps: TableWatch,
  grant: ApiGrant,
) {
  if (!isDelegable(contract.experiments.watchExperimentTables)) return;
  const { authInfo, requestInfo } = serving;
  if (serving.transport !== "http" || serving.era !== "modern" || !authInfo || !requestInfo) return;
  const expiry = (authInfo.expiresAt ?? 0) * 1000;
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return;
  if (requestInfo.signal.aborted) return;
  server.registerTool(
    tableWatchName,
    {
      description:
        "Follow table counts and revisions for up to 35 seconds. Requires progress notifications. Changes can be coalesced. Read the tables again for a current snapshot.",
      inputSchema: zExperimentIdPathParam,
      annotations: { readOnlyHint: true },
    },
    async ({ id }, { mcpReq }) => {
      const finish = (exit: Exit) => {
        deps.calls.note(exits[exit]);
        const text = exit === "INTERRUPTED" ? "STOPPED" : exit;
        return { isError: true, content: [{ type: "text" as const, text }] };
      };
      const progressToken = mcpReq._meta?.progressToken;
      if (progressToken === undefined) return finish("PROGRESS_REQUIRED");
      const stop = new AbortController();
      const signal = AbortSignal.any([mcpReq.signal, requestInfo.signal, stop.signal]);
      const deadline = Math.min(expiry, Date.now() + 35_000);
      const timer = setTimeout(() => stop.abort(), Math.max(0, deadline - Date.now()));
      const active = () => !signal.aborted && Date.now() < deadline;
      let refusal: Exit = "FORBIDDEN";
      const live = async () => {
        if (!active()) return false;
        const actor = await deps.caller.resolve({ authInfo });
        if (!active() || actor.id !== grant.userId) return false;
        const current = await deps.grants.require(authInfo, signal);
        if (
          !active() ||
          current.userId !== grant.userId ||
          current.grantId !== grant.grantId ||
          current.grantVersion !== grant.grantVersion
        )
          return false;
        if ((await deps.dataSource.sourceFor(actor)) !== "store") {
          refusal = "UNAVAILABLE";
          return false;
        }
        return active();
      };
      const follow = async (): Promise<Exit> => {
        const stream = await deps.watch
          .openDelegated(id, grant.userId, live, signal, () => stop.abort("INTERRUPTED"))
          .catch((error: unknown) => {
            if (error instanceof UnauthorizedException || error instanceof ForbiddenException)
              return null;
            throw error;
          });
        if (!active()) return "STOPPED";
        if (!stream) return refusal;
        if (stream.opened.isFailure()) return "UNAVAILABLE";
        let progress = 0;
        for await (const event of stream.opened.value) {
          if (!active()) return "STOPPED";
          const message = JSON.stringify(zExperimentTablesEvent.parse(event));
          const params = { progressToken, progress: ++progress, message };
          if (Buffer.byteLength(JSON.stringify(params)) > 1024 * 1024) return "TOO_LARGE";
          // Source authorization may predate an update queued behind a slow reader.
          if (!(await stream.maySend()) || !active()) return "STOPPED";
          await mcpReq.notify({ method: "notifications/progress", params });
          if (!active()) return "STOPPED";
        }
        return "STOPPED";
      };
      try {
        return finish(await watchUntilStopped(signal, follow));
      } catch (error) {
        if (error instanceof UnauthorizedException || error instanceof ForbiddenException)
          return finish("STOPPED");
        return finish("INTERRUPTED");
      } finally {
        clearTimeout(timer);
        stop.abort();
      }
    },
  );
}

// Race the entire consumer. Neither an in-flight database check nor an SDK
// notification is required to settle before the native slot is released.
export async function watchUntilStopped(
  signal: AbortSignal,
  follow: () => Promise<Exit>,
): Promise<Exit> {
  if (signal.aborted) return "STOPPED";
  const { promise: stopped, resolve } = Promise.withResolvers<Exit>();
  const interrupt = () => resolve(signal.reason === "INTERRUPTED" ? "INTERRUPTED" : "STOPPED");
  signal.addEventListener("abort", interrupt, { once: true });
  try {
    return await Promise.race([follow(), stopped]);
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
}
