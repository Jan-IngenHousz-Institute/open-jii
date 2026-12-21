import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { onTestFinished } from "vitest";

import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { eq, experiments, oauthClients, oauthConsents, profiles } from "@repo/database";
import { API_POLICY, API_READ } from "@repo/mcp/tool-registry";

import { MCP_PATH } from "../../common/modules/mcp/services/auth/mcp-routes";
import { AppError, failure } from "../../common/utils/fp-utils";
import { barrier } from "../../test/barrier";
import { useMcpHarness } from "../../test/mcp/mcp-harness";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { ExperimentTableChangesService } from "../application/services/experiment-table-changes.service";
import { WatchExperimentTablesUseCase } from "../application/use-cases/experiment-data/watch-experiment-tables";
import { SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";
import { ExperimentDataRepository } from "../core/repositories/experiment-data.repository";
import { tableWatchName, watchUntilStopped } from "./table-watch";

const { app, tokenFor, written } = useMcpHarness();
function expectWatchRecord(outcome: string, reason: string) {
  const calls = written
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.msg === "MCP call" && line.tool === tableWatchName);
  expect(calls.at(-1)).toMatchObject({
    operation: "experiments.watchExperimentTables",
    outcome,
    reason,
  });
}

async function fixture({ legacy = false, ttl = 60, shared = false } = {}) {
  const userId = await app.createTestUser();
  const clientId = crypto.randomUUID();
  const scopes = [MCP_SCOPES.read, API_READ];
  const owner = shared ? await app.createTestUser() : userId;
  const {
    experiment: { id },
  } = await app.createExperiment({
    name: "Synthetic trial",
    userId: owner,
    visibility: shared ? "public" : "private",
  });
  await app.store.insert({
    table: "measurements",
    format: "JSONEachRow",
    values: [
      {
        experiment_id: id,
        id: 1,
        user_id: owner,
        timestamp: "2026-10-19 13:00:00.000000",
        processed_timestamp: "2026-10-19 13:00:03",
        device_name: "private-row",
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-10-19 13:00:04",
      },
    ],
  });
  await app.database
    .insert(oauthClients)
    .values({ clientId, name: "Watch test", redirectUris: [] });
  const [consent] = await app.database
    .insert(oauthConsents)
    .values({
      userId,
      clientId,
      scopes,
      resources: [mcpResource],
      writePolicyVersion: API_POLICY,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const token = await tokenFor(userId, {
    azp: clientId,
    scope: scopes.join(" "),
    exp,
    openjii_grant_id: consent.id,
    openjii_grant_version: consent.writeGrantVersion,
  });
  const client = new Client(
    { name: "local-watch", version: "1.0" },
    { versionNegotiation: { mode: legacy ? "legacy" : { pin: "2026-07-28" } } },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(MCP_PATH, await app.application.getUrl()),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
  );
  await client.connect(transport);
  onTestFinished(async () => {
    await client.close();
    await app.database.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
  });
  const changes = app.module.get(ExperimentTableChangesService);
  const released = async () => {
    await vi.waitFor(
      () =>
        expect(changes).toMatchObject({
          streamCount: 0,
          streamsPerUser: new Map(),
          watches: new Map(),
        }),
      {
        timeout: 3000,
      },
    );
  };
  const stop = new AbortController();
  const events: string[] = [];
  const request = { name: tableWatchName, arguments: { id } };
  const run = () =>
    client
      .callTool(request, {
        signal: stop.signal,
        timeout: 6000,
        onprogress: ({ message }) => events.push(message ?? ""),
      })
      .catch(() => null);
  return { userId, id, client, transport, stop, request, run, events, released, consent, exp };
}

it("sends a native table change as progress and releases the subscription on client cancellation", async () => {
  const { client, run, stop, events, released, request } = await fixture();
  expect((await client.listTools()).tools.some((t) => t.name === tableWatchName)).toBe(true);
  expect(await client.callTool(request)).toMatchObject({
    isError: true,
    content: [{ text: "PROGRESS_REQUIRED" }],
  });
  await released();
  expectWatchRecord("refused", "invalid_argument");
  const pending = run();
  await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 4000 });
  stop.abort();
  expect(await pending).toBeNull();
  await released();
  expect(JSON.parse(events[0])).toMatchObject({
    type: "changed",
    tables: [{ identifier: "raw_data", totalRows: 1 }],
  });
  expect(events[0]).not.toContain("private-row");
});

it("does not offer the watch over legacy stateless HTTP", async () => {
  const { client, request, released } = await fixture({ legacy: true });
  expect((await client.listTools()).tools.some((t) => t.name === tableWatchName)).toBe(false);
  const result = await client.callTool(request, { onprogress: vi.fn() }).catch(() => null);
  expect(result === null || result.isError === true).toBe(true);
  await released();
});

it("refuses an account closed before the first event", async () => {
  const { userId, run, released, events } = await fixture();
  await app.database
    .update(profiles)
    .set({ deletedAt: new Date() })
    .where(eq(profiles.userId, userId));
  expect(await run()).toMatchObject({ isError: true, content: [{ text: "FORBIDDEN" }] });
  await released();
  expect(events).toEqual([]);
  expectWatchRecord("refused", "forbidden");
});

it("returns on expiry even while opening a watch and ignores a late grant", async () => {
  const { run, released, events } = await fixture({ ttl: 3 });
  const queued = barrier();
  const resume = barrier();
  const finished = barrier();
  const watch = app.module.get(WatchExperimentTablesUseCase);
  const intercept = vi.spyOn(watch, "openDelegated").mockImplementationOnce(async (...args) => {
    intercept.mockRestore();
    queued.release();
    await resume.wait;
    try {
      return await watch.openDelegated(...args);
    } finally {
      finished.release();
    }
  });
  try {
    const pending = run();
    await queued.wait;
    expect(await pending).toMatchObject({ isError: true, content: [{ text: "STOPPED" }] });
    expectWatchRecord("refused", "cancelled");
    resume.release();
    await finished.wait;
    await released();
    expect(events).toEqual([]);
  } finally {
    resume.release();
    intercept.mockRestore();
  }
}, 10000);

it("refuses a private experiment the caller cannot open", async () => {
  const { client, request, released } = await fixture();
  const owner = await app.createTestUser();
  const {
    experiment: { id },
  } = await app.createExperiment({ name: "Hidden", userId: owner, visibility: "private" });
  const onprogress = vi.fn();
  expect(await client.callTool({ ...request, arguments: { id } }, { onprogress })).toMatchObject({
    isError: true,
    content: [{ text: "FORBIDDEN" }],
  });
  expect(onprogress).not.toHaveBeenCalled();
  await released();
});

it.each([
  "shutdown",
  "grant",
  "account",
  "permission",
  "source change",
  "cancel",
  "disconnect",
  "expiry",
] as const)(
  "drops a queued change on %s and frees the native slot",
  async (reason) => {
    const { userId, id, consent, stop, transport, run, events, released, exp } = await fixture({
      shared: reason === "permission",
      ttl: reason === "expiry" ? 3 : 60,
    });
    const watch = app.module.get(WatchExperimentTablesUseCase);
    const queued = barrier();
    const resume = barrier();
    const finished = barrier();
    const intercept = vi.spyOn(watch, "openDelegated").mockImplementationOnce(async (...args) => {
      intercept.mockRestore();
      const stream = await watch.openDelegated(...args);
      if (!stream) return null;
      return {
        ...stream,
        maySend: async () => {
          queued.release();
          await resume.wait;
          try {
            return await stream.maySend();
          } finally {
            finished.release();
          }
        },
      };
    });
    try {
      const pending = run();
      await queued.wait;
      if (reason === "shutdown") app.module.get(ExperimentTableChangesService).onModuleDestroy();
      if (reason === "source change")
        vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
          "warehouse",
        );
      if (reason === "account")
        await app.database
          .update(profiles)
          .set({ deletedAt: new Date() })
          .where(eq(profiles.userId, userId));
      if (reason === "grant")
        await app.database.delete(oauthConsents).where(eq(oauthConsents.id, consent.id));
      if (reason === "permission")
        await app.database
          .update(experiments)
          .set({ visibility: "private" })
          .where(eq(experiments.id, id));
      if (reason === "cancel") stop.abort();
      if (reason === "disconnect") await transport.close();
      if (reason === "expiry")
        await vi.waitFor(() => expect(Date.now()).toBeGreaterThanOrEqual(exp * 1000), {
          timeout: 4000,
        });
      if (reason === "cancel" || reason === "disconnect" || reason === "expiry") await released();
      if (reason === "expiry") {
        expect(await pending).toMatchObject({ isError: true, content: [{ text: "STOPPED" }] });
        expectWatchRecord("refused", "cancelled");
      }
      resume.release();
      await finished.wait;
      const result = await pending;
      if (reason === "cancel" || reason === "disconnect") expect(result).toBeNull();
      else expect(result).toMatchObject({ isError: true, content: [{ text: "STOPPED" }] });
      expect(events).toEqual([]);
      await released();
    } finally {
      resume.release();
      intercept.mockRestore();
    }
  },
  12000,
);

it("distinguishes an authorized warehouse read from a permission denial", async () => {
  const { run, events, released } = await fixture();
  const source = vi
    .spyOn(app.module.get(ExperimentDataSourceService), "sourceFor")
    .mockResolvedValue("warehouse");
  try {
    expect(await run()).toMatchObject({ isError: true, content: [{ text: "UNAVAILABLE" }] });
    expect(events).toEqual([]);
    await released();
  } finally {
    source.mockRestore();
  }
});

it.each(["listing", "check", "shutdown"])(
  "stops without a final payload after a failed %s",
  async (reason) => {
    const { run, events, released } = await fixture();
    const changes = app.module.get(ExperimentTableChangesService);
    const store = app.module.get<ServingStorePort>(SERVING_STORE_PORT);
    const failed = failure(AppError.unavailable("private-store-detail"));
    const listing = vi.spyOn(app.module.get(ExperimentDataRepository), "listTablesAfresh");
    const check = vi.spyOn(store, "getExperimentChangeMark");
    try {
      if (reason === "listing") listing.mockResolvedValueOnce(failed);
      const pending = run();
      if (reason !== "listing") {
        await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 4000 });
        if (reason === "shutdown") changes.onModuleDestroy();
        else check.mockResolvedValueOnce(failed);
      }
      const result = await pending;
      await released();
      expect(events).toHaveLength(reason === "listing" ? 0 : 1);
      expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "STOPPED" }] });
      expect(result?.structuredContent).toBeUndefined();
      expectWatchRecord("failed", "error");
      expect(JSON.stringify(result)).not.toContain("private-store-detail");
    } finally {
      listing.mockRestore();
      check.mockRestore();
    }
  },
  10000,
);

it("releases the real slot while a notification is stalled and absorbs its late rejection", async () => {
  const { id, userId, stop, released } = await fixture();
  const changes = app.module.get(ExperimentTableChangesService);
  const started = barrier();
  const finished = barrier();
  const notification = barrier();
  const notify = vi.fn(async () => {
    await notification.wait;
    throw new Error("late delivery failure");
  });
  const pending = watchUntilStopped(stop.signal, async () => {
    const opened = changes.open(id, userId, () => Promise.resolve(true), stop.signal);
    if (opened.isFailure()) throw opened.error;
    try {
      for await (const event of opened.value) {
        expect(event.type).toBe("changed");
        started.release();
        await notify();
      }
      return "STOPPED";
    } finally {
      finished.release();
    }
  });
  await started.wait;
  stop.abort();
  await expect(pending).resolves.toBe("STOPPED");
  await released();
  notification.release();
  await finished.wait;
  expect(notify).toHaveBeenCalledOnce();
});
