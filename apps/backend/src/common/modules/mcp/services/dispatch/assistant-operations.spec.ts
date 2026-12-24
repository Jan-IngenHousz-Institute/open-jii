import { HttpException } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { randomUUID } from "node:crypto";

import { agentWritesEnabled } from "@repo/auth/mcp";
import {
  agentCreateRequests,
  agentWrites,
  eq,
  lockUserAccount,
  oauthClients,
  profiles,
  sessions,
  sql,
  workbooks,
} from "@repo/database";
import type { Transaction } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { ReadAgentExperimentDataUseCase } from "../../../../../experiments/application/use-cases/experiment-data/read-agent-experiment-data";
import { reviewedDelegatedOperations } from "../../../../../test/mcp/delegated-inventory";
import { useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { DeleteUserUseCase } from "../../../../../users/application/use-cases/delete-user/delete-user";
import { AgentWriteRepository } from "../../../../../users/core/repositories/agent-write.repository";
import { ASSISTANT_CLIENT } from "../../../../config/agent-requests";
import { assertSuccess, success } from "../../../../utils/fp-utils";
import { McpIdentity } from "../auth/mcp-tokens";
import type { AssistantCaller } from "../auth/session-authority";
import { MCP_CALL_MESSAGE } from "../calls/call-log";
import { publishedOperations } from "../catalogue/published-api";
import { MCP_AGENT_WRITES } from "./agent-write.port";
import type { AgentWritePort } from "./agent-write.port";
import { ASK_WHEN, CHANGE_GROUPS, READS_FOR_CHANGES } from "./assistant-changes";
import { ApprovalRequired, AssistantOperations } from "./assistant-operations";
import type { AssistantCall, AssistantToolName } from "./assistant-operations";
import { digest } from "./digest";
import { InternalOperationDispatch } from "./internal-operation-dispatch";

const suite = useMcpHarness();
const { app } = suite;
afterEach(() => app.afterEach());

const CREATE = "workbooks.createWorkbook";
const draft = { name: "Light curve", visibility: "private" };
const emptySheet = {
  name: "Plots",
  columns: [{ id: "plot", name: "plot", type: "string" }],
  rows: [],
  identifierColumnId: "plot",
  experimentQuestionId: "question",
};

async function researcher() {
  const userId = await app.createTestUser({});
  const [session] = await app.database
    .insert(sessions)
    .values({ userId, token: randomUUID(), expiresAt: new Date(Date.now() + 60_000) })
    .returning();
  const allowed = { use: true, change: true };
  const caller: AssistantCaller = {
    session: { id: session.id, userId },
    mayUseAssistant: () => Promise.resolve(allowed.use),
    mayChange: () => Promise.resolve(allowed.change),
  };
  const assistant = app.module.get(AssistantOperations);
  return {
    userId,
    allowed,
    caller,
    find: (query: string) => assistant.find(caller, query),
    use: (tool: AssistantToolName, input: unknown) =>
      assistant.use(caller, tool, input, new AbortController().signal),
    call: (request: AssistantCall, signal = new AbortController().signal) =>
      assistant.call(caller, request, signal),
    endSession: () => app.database.delete(sessions).where(eq(sessions.id, session.id)),
    writes: () => app.database.select().from(agentWrites).where(eq(agentWrites.userId, userId)),
    workbooks: () => app.database.select().from(workbooks).where(eq(workbooks.createdBy, userId)),
  };
}
type Researcher = Awaited<ReturnType<typeof researcher>>;

/** Holds the person's nth "may use the assistant" check until `answer` is called. */
function holdCheck({ caller }: Researcher, nth: number) {
  const asked = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  let asks = 0;
  caller.mayUseAssistant = async () => {
    asks += 1;
    if (asks === nth) {
      asked.resolve();
      await answered.promise;
    }
    return true;
  };
  return { asked: asked.promise, answer: () => answered.resolve() };
}

async function refusal(run: Promise<unknown>) {
  const error: unknown = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof HttpException)) throw new Error("Expected a refusal");
  return error;
}

/** False while the call is still waiting, for example for a row someone else has locked. */
function settlesSoon(call: Promise<unknown> | undefined) {
  const settled = call?.then(
    () => true,
    () => true,
  );
  return Promise.race([
    settled,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 200)),
  ]);
}

type Revocation = [string, number, (person: Researcher) => Promise<unknown>];
const accessEnds: Revocation[] = [
  ["the researcher signs out", 401, (person) => person.endSession()],
  [
    "the session expires",
    401,
    ({ caller }) =>
      app.database
        .update(sessions)
        .set({ expiresAt: new Date(Date.now() - 1) })
        .where(eq(sessions.id, caller.session.id)),
  ],
  [
    "the account closes",
    401,
    async ({ userId }) => assertSuccess(await app.module.get(DeleteUserUseCase).execute(userId)),
  ],
  [
    "a closed account still has a session",
    401,
    ({ userId }) =>
      app.database
        .update(profiles)
        .set({ deletedAt: new Date() })
        .where(eq(profiles.userId, userId)),
  ],
];
const withdrawn: Revocation = [
  "the assistant is withdrawn",
  403,
  ({ allowed }) => Promise.resolve((allowed.use = false)),
];
const revocations = [...accessEnds, withdrawn];

describe("reads", () => {
  it("gives every tool as a connected app has it, with the same results and refusals", async () => {
    const person = await researcher();
    person.allowed.change = false;
    const { experiment } = await app.createExperiment({
      name: "Shade trial",
      userId: person.userId,
    });
    const { experiment: hidden } = await app.createExperiment({
      name: "Hidden trial",
      userId: await app.createTestUser({}),
      visibility: "private",
    });
    const protocol = await app.createProtocol({ name: "Shade", createdBy: person.userId });
    const data = app.module.get(ReadAgentExperimentDataUseCase);
    const page = { page: 1, pageSize: 2, totalRows: 40, totalPages: 20 };
    const rows = [{ plot: "7" }, { plot: null }];
    vi.spyOn(data, "readRows").mockImplementation(async (_input, resolveUser) => {
      await resolveUser();
      return success({ ...page, columns: [], rows, totalsSource: "separateQuery", nextPage: 2 });
    });
    const client = await connectMcpClient(app.application, {
      token: await suite.tokenFor(person.userId),
    });
    try {
      const { tools } = await client.listTools();
      const withoutDialect = ({ $schema: _, ...schema }: Record<string, unknown>) => schema;
      const own = app.module.get(AssistantOperations).tools();
      expect(own).toHaveLength(7);
      for (const { name, description, inputSchema } of own) {
        const listed = tools.find((tool) => tool.name === name);
        expect(description).toBe(listed?.description);
        expect(withoutDialect(inputSchema)).toEqual(withoutDialect(listed?.inputSchema ?? {}));
      }

      const reads: [AssistantToolName, Record<string, unknown>][] = [
        ["search", { query: "Shade" }],
        ["fetch", { id: protocol.id }],
        ["fetch", { id: experiment.id, type: "experiment" }],
        ["list_experiments", { scope: "related" }],
        ["read_experiment_rows", { id: experiment.id, tableName: "raw_data", pageSize: 2 }],
        ["find_operation", { query: "protocol" }],
        ["call_operation", { name: "protocols.getProtocol", input: { id: protocol.id } }],
      ];
      for (const [name, args] of reads) {
        const mcp = await client.callTool({ name, arguments: args });
        expect(mcp.isError, name).not.toBe(true);
        expect(await person.use(name, args), name).toEqual(mcp.structuredContent);
      }
      const refused: [AssistantToolName, Record<string, unknown>][] = [
        ["fetch", { id: hidden.id }],
        ["fetch", { id: randomUUID() }],
        ["list_experiment_tables", { id: hidden.id }],
        ["call_operation", { name: "workbooks.createWorkbook", input: draft }],
      ];
      for (const [name, args] of refused) {
        const mcp = await client.callTool({ name, arguments: args });
        const { message } = await refusal(person.use(name, args));
        expect(mcp.isError, name).toBe(true);
        if (name !== "call_operation") {
          expect(mcp.content, name).toEqual([{ type: "text", text: message }]);
        }
        expect(message).not.toContain("Hidden trial");
      }
    } finally {
      await client.close();
    }
  });

  it("answers and refuses exactly as a connected app's call does", async () => {
    const person = await researcher();
    const own = await app.createWorkbook({
      name: "Own private workbook",
      createdBy: person.userId,
      visibility: "private",
    });
    const { experiment: hidden } = await app.createExperiment({
      name: "Hidden trial",
      userId: await app.createTestUser({}),
      visibility: "private",
    });
    const client = await connectMcpClient(app.application, {
      token: await suite.tokenFor(person.userId),
    });
    try {
      const viaMcp = (name: string, input: Record<string, unknown>) =>
        client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });

      for (const [name, input] of [
        ["workbooks.getWorkbook", { id: own.id }],
        ["search.globalSearch", { query: "private" }],
      ] as const) {
        const mcp = await viaMcp(name, input);
        expect(mcp.isError, name).not.toBe(true);
        expect(await person.call({ name, input }), name).toEqual(mcp.structuredContent);
      }
      for (const [name, input] of [
        ["experiments.getExperiment", { id: hidden.id }],
        ["workbooks.getWorkbook", { id: "not-an-id" }],
        ["workbooks.getWorkbook", { id: randomUUID() }],
        ["workbooks.unknown", {}],
      ] as const) {
        const mcp = await viaMcp(name, input);
        expect(mcp.isError, name).toBe(true);
        const { message } = await refusal(person.call({ name, input }));
        expect(mcp.content, name).toEqual([{ type: "text", text: message }]);
        expect(message).not.toContain("Hidden trial");
      }
    } finally {
      await client.close();
    }
  });

  it.each(revocations)("stops at the next call once %s", async (_label, status, revoke) => {
    const person = await researcher();
    const createdBy = await app.createTestUser({});
    const { id } = await app.createWorkbook({ name: "Shared", createdBy, visibility: "public" });
    const read = { name: "workbooks.getWorkbook", input: { id } };
    await person.call(read);
    await revoke(person);
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    expect((await refusal(person.call(read))).getStatus()).toBe(status);
    expect((await refusal(person.find("workbooks"))).getStatus()).toBe(status);
    expect((await refusal(person.call({ name: CREATE, input: draft }))).getStatus()).toBe(status);
    const never = { name: "workbooks.deleteWorkbook", input: { id } };
    expect((await refusal(person.call(never))).getStatus()).toBe(status);
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.writes()).toEqual([]);
  });

  it.each(accessEnds)(
    "returns nothing when, during the check, %s",
    async (_label, status, revoke) => {
      const person = await researcher();
      const createdBy = await app.createTestUser({});
      const { id } = await app.createWorkbook({ name: "Shared", createdBy, visibility: "public" });
      const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
      const check = holdCheck(person, 1);
      const denied = refusal(person.call({ name: "workbooks.getWorkbook", input: { id } }));
      await check.asked;
      await revoke(person);
      check.answer();
      expect((await denied).getStatus()).toBe(status);
      expect(dispatch).not.toHaveBeenCalled();
    },
  );

  it("does not accept another researcher's session or an API key's stand-in", async () => {
    const person = await researcher();
    const other = await researcher();
    const read = { name: "protocols.listProtocols", input: {} };
    const assistant = app.module.get(AssistantOperations);
    for (const id of [other.caller.session.id, "api-key-session"]) {
      const caller = { ...person.caller, session: { id, userId: person.userId } };
      const denied = await refusal(assistant.call(caller, read, new AbortController().signal));
      expect(denied.getStatus()).toBe(401);
    }
  });

  it("stops when the caller cancels", async () => {
    const person = await researcher();
    const read = { name: "protocols.listProtocols", input: {} };
    expect((await refusal(person.call(read, AbortSignal.abort()))).message).toBe(
      "The read was cancelled.",
    );
  });
});

describe("the limits on what a connected app may pass", () => {
  it.each(["", "two words", "k".repeat(129)])(
    "refuses the idempotency key %j without making a change",
    async (idempotencyKey) => {
      const person = await researcher();
      const request = { name: CREATE, input: draft, idempotencyKey };
      const denied = await Promise.all(
        Array.from({ length: 10 }, () => refusal(person.call(request))),
      );
      for (const error of denied) {
        expect(error.getStatus()).toBe(400);
        expect(error.message).toContain("`idempotencyKey`");
      }
      expect(await person.workbooks()).toEqual([]);
      expect(await person.writes()).toEqual([]);
    },
  );

  it("refuses a name or query that is empty or too long", async () => {
    const person = await researcher();
    for (const name of ["", "n".repeat(101)])
      expect((await refusal(person.call({ name, input: {} }))).getStatus()).toBe(400);
    for (const query of [" ", "q".repeat(201)])
      expect((await refusal(person.find(query))).getStatus()).toBe(400);
  });
});

it.skipIf(agentWritesEnabled)(
  "makes no change while agent writes are switched off on the server, but still reads",
  async () => {
    const person = await researcher();
    const { id } = await app.createWorkbook({ name: "Mine", createdBy: person.userId });
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    const publish = { name: "workbooks.publishWorkbookVersion", input: { id } };
    const approval = { operation: publish.name, inputDigest: digest(publish.input) };
    for (const change of [{ name: CREATE, input: draft }, publish, { ...publish, approval }]) {
      const denied = await refusal(person.call(change));
      expect(denied).not.toBeInstanceOf(ApprovalRequired);
      expect(denied.getStatus()).toBe(403);
      expect((await person.find(change.name)).map(({ name }) => name)).not.toContain(change.name);
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.writes()).toEqual([]);
    const read = { name: "workbooks.getWorkbook", input: { id } };
    expect((await person.find(read.name)).map(({ name }) => name)).toEqual([read.name]);
    expect((await person.call(read)).result).toMatchObject({ id, name: "Mine" });
  },
);

describe.runIf(agentWritesEnabled)("changes", () => {
  it("records an ordinary change under the assistant's own name", async () => {
    const person = await researcher();
    const { result } = await person.call({ name: CREATE, input: draft });
    expect(result).toMatchObject(draft);
    expect(await person.writes()).toMatchObject([
      {
        clientId: ASSISTANT_CLIENT.id,
        clientName: "Ask openJII",
        operation: CREATE,
        outcome: "succeeded",
      },
    ]);
  });

  it("refuses an edit based on an older revision", async () => {
    const person = await researcher();
    const { id } = await app.createWorkbook({ name: "Mine", createdBy: person.userId });
    const edit = (name: string) =>
      person.call({
        name: "workbooks.updateWorkbook",
        input: { id, name, expectedRevision: "1" },
      });
    await edit("First edit");
    expect((await refusal(edit("Second edit"))).message).toBe(
      "stale_source: Refresh the changed resource and reapply the edit.",
    );
    expect((await person.workbooks()).map(({ name }) => name)).toEqual(["First edit"]);
  });

  const switchedOff: Revocation = [
    "changes are turned off",
    403,
    ({ allowed }) => Promise.resolve((allowed.change = false)),
  ];

  it.each([...revocations, switchedOff])(
    "does not send a reserved change once %s",
    async (_label, status, revoke) => {
      const person = await researcher();
      const store = app.module.get<AgentWritePort>(MCP_AGENT_WRITES);
      vi.spyOn(store, "begin").mockImplementationOnce(async (...args) => {
        const reserved = await store.begin(...args);
        await revoke(person);
        return reserved;
      });
      const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
      const idempotencyKey = randomUUID();
      const denied = await refusal(person.call({ name: CREATE, input: draft, idempotencyKey }));
      expect(denied.getStatus()).toBe(status);
      expect(dispatch).not.toHaveBeenCalled();
      expect(await person.workbooks()).toEqual([]);
      expect(await person.writes()).toMatchObject([{ outcome: "failed" }]);
      expect(await app.database.select().from(agentCreateRequests)).toEqual([]);
    },
  );

  it.each([...accessEnds, switchedOff])(
    "does not send a reserved change when, during the last check, %s",
    async (_label, status, revoke) => {
      const person = await researcher();
      const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
      const check = holdCheck(person, 3);
      const denied = refusal(person.call({ name: CREATE, input: draft }));
      await check.asked;
      expect(await person.writes()).toHaveLength(1);
      await revoke(person);
      check.answer();
      expect((await denied).getStatus()).toBe(status);
      expect(dispatch).not.toHaveBeenCalled();
      expect(await person.workbooks()).toEqual([]);
      expect(await person.writes()).toMatchObject([{ outcome: "failed" }]);
    },
  );

  it.each([...accessEnds, switchedOff])(
    "does not reserve a waiting change once %s",
    async (_label, _status, revoke) => {
      const person = await researcher();
      const idempotencyKey = randomUUID();
      const key = JSON.stringify([person.userId, ASSISTANT_CLIENT.id, CREATE, idempotencyKey]);
      const begin = vi.spyOn(app.module.get<AgentWritePort>(MCP_AGENT_WRITES), "begin");
      const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
      const waiting = await app.database.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
        const denied = refusal(person.call({ name: CREATE, input: draft, idempotencyKey }));
        await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
        await revoke(person);
        return { denied };
      });
      expect((await waiting.denied).message).toContain("access_lost");
      expect(dispatch).not.toHaveBeenCalled();
      expect(await person.writes()).toEqual([]);
    },
  );

  it("asks whether the assistant is allowed before and after a reservation, never during it", async () => {
    const person = await researcher();
    const store = app.module.get<AgentWritePort>(MCP_AGENT_WRITES);
    const order: string[] = [];
    person.caller.mayUseAssistant = () => {
      order.push("asked");
      return Promise.resolve(!order.includes("reserved"));
    };
    vi.spyOn(store, "begin").mockImplementationOnce(async (...args) => {
      order.push("reserving");
      const reserved = await store.begin(...args);
      order.push("reserved");
      return reserved;
    });
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    const denied = await refusal(person.call({ name: CREATE, input: draft }));
    expect(denied.getStatus()).toBe(403);
    expect(order).toEqual(["asked", "asked", "reserving", "reserved", "asked"]);
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.writes()).toMatchObject([{ outcome: "failed" }]);
  });

  it.each<[string, (tx: Transaction, person: Researcher) => Promise<unknown>]>([
    [
      "a sign-out",
      (tx, { caller }) => tx.delete(sessions).where(eq(sessions.id, caller.session.id)),
    ],
    [
      "an account closure",
      async (tx, { userId }) => {
        await lockUserAccount(tx, userId, "update");
        await tx.update(profiles).set({ deletedAt: new Date() }).where(eq(profiles.userId, userId));
      },
    ],
  ])("waits for %s that is being saved, then refuses", async (_label, end) => {
    const person = await researcher();
    const begin = vi.spyOn(app.module.get<AgentWritePort>(MCP_AGENT_WRITES), "begin");
    let denied: Promise<HttpException> | undefined;
    await app.database.transaction(async (tx) => {
      await end(tx, person);
      denied = refusal(person.call({ name: CREATE, input: draft }));
      await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
      expect(await settlesSoon(denied)).toBe(false);
    });
    expect((await denied)?.message).toContain("access_lost");
    expect(await person.writes()).toEqual([]);
    expect(await person.workbooks()).toEqual([]);
  });

  it("does not send a reserved change when changes are turned off during the last account lookup", async () => {
    const person = await researcher();
    const store = app.module.get<AgentWritePort>(MCP_AGENT_WRITES);
    const identity = app.module.get(McpIdentity);
    vi.spyOn(store, "begin").mockImplementationOnce(async (...args) => {
      const reserved = await store.begin(...args);
      vi.spyOn(identity, "resolve").mockImplementationOnce((context) => {
        person.allowed.change = false;
        return identity.resolve(context);
      });
      return reserved;
    });
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    const denied = await refusal(person.call({ name: CREATE, input: draft }));
    expect(person.allowed.change).toBe(false);
    expect(denied.getStatus()).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.workbooks()).toEqual([]);
    expect(await person.writes()).toMatchObject([{ outcome: "failed" }]);
  });

  it("lists no changes when they are turned off during the assistant check", async () => {
    const person = await researcher();
    const check = holdCheck(person, 1);
    const listed = person.find(CREATE);
    await check.asked;
    person.allowed.change = false;
    check.answer();
    expect((await listed).map(({ name }) => name)).not.toContain(CREATE);
  });

  it("lists nothing when the session ends while the change setting is read", async () => {
    const person = await researcher();
    person.caller.mayChange = async () => {
      await person.endSession();
      return true;
    };
    expect((await refusal(person.find(CREATE))).getStatus()).toBe(401);
  });

  it("checks the change setting inside the reservation's transaction", async () => {
    const person = await researcher();
    // Stands in for the setting's own table: a row the check can lock.
    person.caller.mayChange = async (db) => {
      const rows = await db
        .select({ bio: profiles.bio })
        .from(profiles)
        .where(eq(profiles.userId, person.userId))
        .for("share");
      return rows[0]?.bio !== "off";
    };
    const begin = vi.spyOn(app.module.get<AgentWritePort>(MCP_AGENT_WRITES), "begin");
    const idempotencyKey = randomUUID();
    const key = JSON.stringify([person.userId, ASSISTANT_CLIENT.id, CREATE, idempotencyKey]);
    let denied: Promise<HttpException> | undefined;
    await app.database.transaction(async (off) => {
      await app.database.transaction(async (hold) => {
        await hold.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
        denied = refusal(person.call({ name: CREATE, input: draft, idempotencyKey }));
        await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
        await off.update(profiles).set({ bio: "off" }).where(eq(profiles.userId, person.userId));
      });
      // The reservation now has its key and waits for this uncommitted row.
      expect(await settlesSoon(denied)).toBe(false);
    });
    expect((await denied)?.message).toContain("access_lost");
    expect(await person.writes()).toEqual([]);
  });

  it("makes one change from ten simultaneous calls with one key", async () => {
    const person = await researcher();
    const request = { name: CREATE, input: draft, idempotencyKey: randomUUID() };
    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () => person.call(request)),
    );
    expect(attempts.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    for (const attempt of attempts) {
      if (attempt.status === "rejected")
        expect(attempt.reason).toMatchObject({ code: "idempotency_conflict" });
    }
    expect(await person.workbooks()).toHaveLength(1);
    expect(await person.writes()).toHaveLength(1);
  });

  it("sends a change that needs a yes only with approval of that exact change", async () => {
    const person = await researcher();
    const { id } = await app.createWorkbook({ name: "Mine", createdBy: person.userId });
    const { id: otherId } = await app.createWorkbook({ name: "Other", createdBy: person.userId });
    const name = "workbooks.publishWorkbookVersion";
    const input = { id };
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");

    const asked = await refusal(person.call({ name, input }));
    if (!(asked instanceof ApprovalRequired)) throw asked;
    const { operation, inputDigest } = asked;
    expect({ operation, inputDigest }).toEqual({ operation: name, inputDigest: digest(input) });

    for (const [request, approval] of [
      [
        { name, input: { id: otherId } },
        { operation, inputDigest },
      ],
      [
        { name, input },
        { operation: "workbooks.setVisibility", inputDigest },
      ],
      [
        { name, input },
        { operation, inputDigest: digest({ id: otherId }) },
      ],
    ] as const) {
      const denied = await refusal(person.call({ ...request, approval }));
      expect(denied).toBeInstanceOf(ApprovalRequired);
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.writes()).toEqual([]);

    await person.call({ name, input, approval: asked });
    expect(dispatch).toHaveBeenCalledOnce();
    expect(await person.writes()).toMatchObject([{ operation: name, outcome: "succeeded" }]);
  });

  it("runs the change as it was when the call began", async () => {
    const person = await researcher();
    const input = { ...draft, metadata: { site: { name: "Wageningen" } } };
    const running = person.call({ name: CREATE, input });
    input.visibility = "public";
    input.metadata.site.name = "Edited later";
    await running;
    expect(await person.workbooks()).toMatchObject([
      { ...draft, metadata: { site: { name: "Wageningen" } } },
    ]);
  });

  it.each([
    [
      "shows a private workbook's cells to everyone who can see the experiment",
      "experiments.setWorkbookVersion",
      { id: randomUUID(), versionId: randomUUID() },
    ],
    [
      "opens an archived experiment's join codes again",
      "experiments.updateExperiment",
      { id: randomUUID(), status: "active" },
    ],
    [
      "deletes every location left out of the list",
      "experiments.updateExperimentLocations",
      { id: randomUUID(), locations: [] },
    ],
    [
      "deletes everything left out of the metadata sheet",
      "experiments.updateExperimentMetadata",
      { id: randomUUID(), metadataId: randomUUID(), metadata: emptySheet },
    ],
    [
      "deletes the text left out of a flag",
      "experiments.updateAnnotation",
      {
        id: randomUUID(),
        annotationId: randomUUID(),
        content: { type: "flag", flagType: "outlier" },
      },
    ],
    ["runs code on paid compute", "macros.executeMacro", { id: randomUUID(), data: { value: 1 } }],
  ])("asks before a change that %s (%s)", async (_reason, name, input) => {
    const person = await researcher();
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    expect(await refusal(person.call({ name, input }))).toBeInstanceOf(ApprovalRequired);
    expect(dispatch).not.toHaveBeenCalled();
    expect(await person.writes()).toEqual([]);
  });

  it.each([
    { name: "Public by default" },
    { ...draft, visibility: "public" },
    { ...draft, organizationId: randomUUID() },
  ])("asks before creating something others can see (%o)", async (input) => {
    const person = await researcher();
    expect(await refusal(person.call({ name: CREATE, input }))).toBeInstanceOf(ApprovalRequired);
    expect(await person.writes()).toEqual([]);
    expect(await person.workbooks()).toEqual([]);
  });

  it("checks the input before asking for a yes", async () => {
    const person = await researcher();
    const denied = await refusal(person.call({ name: "workbooks.setVisibility", input: {} }));
    expect(denied).not.toBeInstanceOf(ApprovalRequired);
    expect(denied.message).toContain("Invalid input");
  });

  it("neither lists nor runs changes, or the reads that serve them, while they are off", async () => {
    const person = await researcher();
    const { id } = await app.createWorkbook({ name: "Mine", createdBy: person.userId });
    const grants = { name: "sharing.listGrants", input: { resourceType: "workbook", id } };
    const names = async (query: string) => (await person.find(query)).map(({ name }) => name);
    expect(await names(CREATE)).toEqual([CREATE]);
    expect(await names(grants.name)).toEqual([grants.name]);
    expect((await person.call(grants)).result).toBeInstanceOf(Array);

    person.allowed.change = false;
    expect(await names(CREATE)).not.toContain(CREATE);
    expect(await names(grants.name)).not.toContain(grants.name);
    expect((await refusal(person.call(grants))).getStatus()).toBe(403);
    expect((await refusal(person.call({ name: CREATE, input: draft }))).getStatus()).toBe(403);
    expect(await names("workbooks.getWorkbook")).toEqual(["workbooks.getWorkbook"]);
    expect(await person.writes()).toEqual([]);
  });

  it("does not list the assistant as a disconnected app", async () => {
    const person = await researcher();
    await person.call({ name: CREATE, input: draft });
    const app2 = { userId: person.userId, clientId: randomUUID(), clientName: "Notebook" };
    await app.database
      .insert(agentWrites)
      .values({ ...app2, operation: CREATE, requestId: randomUUID() });
    expect(await app.module.get(AgentWriteRepository).listDisconnected(person.userId)).toEqual([
      app2,
    ]);
  });

  it("cannot be impersonated by an OAuth client", async () => {
    const auth = suite.auth;
    const base = `${auth.options.baseURL}/api/v1/auth`;
    const registered = await auth.handler(
      new Request(`${base}/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: ASSISTANT_CLIENT.id,
          redirect_uris: ["http://127.0.0.1/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(registered.ok).toBe(false);
    const query = new URLSearchParams({
      client_id: ASSISTANT_CLIENT.id,
      response_type: "code",
      redirect_uri: "http://127.0.0.1/callback",
      code_challenge: "x".repeat(43),
      code_challenge_method: "S256",
    });
    const authorized = await auth.handler(new Request(`${base}/oauth2/authorize?${query}`));
    expect(authorized.headers.get("location") ?? "").not.toContain("code=");
    expect(
      await app.database
        .select()
        .from(oauthClients)
        .where(eq(oauthClients.clientId, ASSISTANT_CLIENT.id)),
    ).toEqual([]);
  });
});

describe("the change table", () => {
  const operations = publishedOperations();
  const mutations = operations.filter(({ mutation }) => mutation);

  it("places every published change in a group and names no other", () => {
    expect(Object.keys(CHANGE_GROUPS).sort()).toEqual(mutations.map(({ name }) => name).sort());
    expect(reviewedDelegatedOperations).toEqual(
      expect.arrayContaining([...Object.keys(CHANGE_GROUPS), ...READS_FOR_CHANGES]),
    );
  });

  it("asks about every ordinary input that decides who can see or join an item", () => {
    const audience = [
      "visibility",
      "organizationId",
      "members",
      "embargoUntil",
      "anonymizeContributors",
      // Archiving closes an experiment's join codes, and making it active opens them again.
      "status",
    ];
    const expected = mutations.flatMap(({ name, method, inputSchema }) => {
      const fields = Object.keys(inputSchema.properties ?? {}).filter(
        // Something new has no join codes yet.
        (field) => field !== "status" || method !== "POST",
      );
      const found = audience.filter((field) => fields.includes(field));
      return CHANGE_GROUPS[name] === "ordinary" && found.length > 0 ? [[name, found]] : [];
    });
    const covered = Object.entries(ASK_WHEN).map(([name, { notPrivate, fields }]) => [
      name,
      audience.filter((field) => (field === "visibility" ? notPrivate : fields.includes(field))),
    ]);
    expect(Object.fromEntries(covered)).toEqual(Object.fromEntries(expected));
  });

  it("runs straight away only the reviewed updates that replace a list or document", () => {
    const replaced = mutations
      .filter(
        ({ name, method }) => CHANGE_GROUPS[name] === "ordinary" && /^(PUT|PATCH)$/.test(method),
      )
      .map(({ name, inputSchema }) => {
        const fields = Object.entries(inputSchema.properties ?? {})
          .filter(([, schema]) => /"type":"(array|object)"|"\$ref"/.test(JSON.stringify(schema)))
          .map(([field]) => field);
        return [name, fields] as const;
      })
      .filter(([, fields]) => fields.length > 0);
    // What one of these fields leaves out is deleted, so anything new here needs a decision.
    expect(Object.fromEntries(replaced)).toEqual({
      "experiments.updateFlow": ["nodes", "edges"],
      "experiments.updateExperimentDashboard": ["layout", "widgets"],
      "experiments.updateExperimentVisualization": ["config", "dataConfig"],
      "protocols.updateProtocol": ["code"],
      "workbooks.updateWorkbook": ["cells", "metadata"],
    });
  });

  it("names only published reads that the basic set leaves out", () => {
    for (const name of READS_FOR_CHANGES) {
      const operation = operations.find((item) => item.name === name);
      expect(operation?.mutation, name).toBe(false);
      expect(operation?.entry.procedure["~orpc"].meta, name).not.toHaveProperty("basicRead");
    }
  });

  it.runIf(agentWritesEnabled)(
    "finds each offered change with its group, and never finds or runs the rest",
    async () => {
      const person = await researcher();
      const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
      for (const { name, inputSchema, outputSchema } of mutations) {
        const group = CHANGE_GROUPS[name];
        const found = await person.find(name);
        if (group === "never") {
          expect(found.map((item) => item.name)).not.toContain(name);
          const denied = await refusal(person.call({ name, input: {} }));
          expect([denied.getStatus(), denied.message], name).toEqual([403, "Forbidden"]);
        } else {
          expect(found).toEqual([
            expect.objectContaining({ name, change: group, inputSchema, outputSchema }),
          ]);
        }
      }
      expect(dispatch).not.toHaveBeenCalled();
      expect(await person.writes()).toEqual([]);
    },
  );

  it.each(["iot.issueIotCredentials", "agentWrites.listAgentWrites", "users.getUserProfile"])(
    "does not reach %s, which is unpublished or not offered",
    async (name) => {
      const person = await researcher();
      expect((await person.find(name)).map((item) => item.name)).not.toContain(name);
      expect((await refusal(person.call({ name, input: {} }))).getStatus()).toBe(404);
    },
  );
});

describe("logging", () => {
  const lines = () => suite.written.map((line) => JSON.parse(line) as Record<string, unknown>);
  const records = () => lines().filter(({ msg }) => msg === MCP_CALL_MESSAGE);

  it.runIf(agentWritesEnabled)(
    "records the operation, outcome and duration but no input or answer",
    async () => {
      const person = await researcher();
      suite.written.length = 0;
      const secret = "unpublished-cultivar-name";
      await person.call({ name: CREATE, input: { ...draft, name: secret } });
      await refusal(person.call({ name: CREATE, input: { name: secret } }));
      await person.find(secret);

      const caller = { clientId: ASSISTANT_CLIENT.id, userId: person.userId };
      const durationMs = expect.any(Number) as number;
      expect(records()).toEqual([
        expect.objectContaining({
          ...caller,
          tool: "call_operation",
          operation: CREATE,
          outcome: "succeeded",
          durationMs,
        }),
        expect.objectContaining({
          ...caller,
          tool: "call_operation",
          operation: CREATE,
          outcome: "refused",
          reason: "forbidden",
          durationMs,
        }),
        expect.objectContaining({ ...caller, tool: "find_operation", outcome: "succeeded" }),
      ]);
      expect(suite.written.join("\n")).not.toContain(secret);
    },
  );

  it("keeps an unexpected failure's text from the model and the log", async () => {
    const person = await researcher();
    suite.written.length = 0;
    person.caller.mayUseAssistant = () => Promise.reject(new Error("private flag detail"));
    const failed = await refusal(person.call({ name: "protocols.listProtocols", input: {} }));
    expect([failed.getStatus(), failed.message]).toEqual([500, "Internal server error"]);
    expect(records()).toMatchObject([{ outcome: "failed", reason: "error" }]);
    expect(lines().find(({ msg }) => msg === "MCP request failed")).not.toHaveProperty("route");
    expect(suite.written.join("\n")).not.toContain("private flag detail");
  });
});
