import { eq } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";

import type { Transaction } from "../../../../common/transaction.server.ts";
import { seedCommands } from "../../../../db/schema.ts";
import type { JsonObject } from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { seedTransactionState } from "./seed-store.server.ts";

const commandBrand = Symbol("seed-command");
export interface SeedCommandContext {
  readonly [commandBrand]: true;
  readonly commandId: string;
}
const commands = new WeakMap<
  SeedCommandContext,
  { tx: Transaction; scope: SeedScope; ready: boolean }
>();
export class SeedCommandConflict extends SeedError {
  readonly status = 409;
}
export function assertSeedCommandContext(
  tx: Transaction,
  scope: SeedScope,
  command: SeedCommandContext,
) {
  const active = commands.get(command);
  if (!active?.ready || active.tx !== tx || active.scope !== scope)
    throw new SeedError("Stock effects require the current seed command");
}

function canonical(value: unknown, depth = 0): string {
  if (depth > 30) throw new SeedError("Seed command is too complex");
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item, depth + 1)).join(",")}]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(Reflect.get(value, key), depth + 1)}`)
      .join(",")}}`;
  throw new SeedError("Seed command must contain JSON values");
}

/** Caller owns seedWrite's lock/transaction. Planning allocates ids, never writes. */
export async function runSeedCommand<T extends JsonObject>(
  tx: Transaction,
  scope: SeedScope,
  input: { requestId: string; kind: string; payload: JsonObject },
  plan: (command: SeedCommandContext) => Promise<{ result: T; apply: () => Promise<void> }>,
): Promise<T> {
  const transaction = seedTransactionState(tx);
  if (transaction.commandActive || transaction.failed) {
    transaction.failed = true;
    throw new SeedError("A seed command is already active or failed");
  }
  transaction.commandActive = true;
  let command: SeedCommandContext | undefined;
  try {
    if (
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.requestId) ||
      !/^[a-z][a-z0-9_]{0,79}$/.test(input.kind)
    )
      throw new SeedError("Invalid seed command");
    const payload = canonical(input.payload);
    if (Buffer.byteLength(payload) > 1_000_000) throw new SeedError("Seed command is too large");
    const payloadHash = createHash("sha256").update(payload).digest("hex");
    const [existing] = await tx
      .select()
      .from(seedCommands)
      .where(seedWhere(scope, seedCommands, eq(seedCommands.requestId, input.requestId)));
    if (existing) {
      if (
        existing.kind !== input.kind ||
        existing.payloadHash !== payloadHash ||
        existing.actorId !== scope.actorId
      )
        throw new SeedCommandConflict("This seed command id is already used for different input");
      return existing.result as T;
    }
    command = Object.freeze({
      [commandBrand]: true as const,
      commandId: randomUUID(),
    });
    const state = { tx, scope, ready: false };
    commands.set(command, state);
    const { result, apply } = await plan(command);
    const encoded = canonical(result);
    if (Buffer.byteLength(encoded) > 1_000_000)
      throw new SeedError("Seed command result is too large");
    // Snapshot before effects: a closure mutating its planned result must not
    // make the first response disagree with the immutable replay receipt.
    const savedResult = JSON.parse(encoded) as T;
    await tx.insert(seedCommands).values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: scope.actorId,
      id: command.commandId,
      requestId: input.requestId,
      kind: input.kind,
      payloadHash,
      result: savedResult,
    });
    state.ready = true;
    await apply();
    return savedResult;
  } catch (error) {
    transaction.failed = true;
    throw error;
  } finally {
    if (command) commands.delete(command);
    transaction.commandActive = false;
  }
}
